'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isTestSamplePropertyId,
  type AlertItem,
  type PointLedgerItem,
  type RegistryDocumentItem,
  type RegistryProperty,
  type WatchItem,
} from '@/lib/demo-catalog';
import {
  calculatePdfViewCharge,
  calculateWatchlistCharge,
  getKstDateKey,
  POINTS_CONFIG,
} from '@/lib/points-config';
import { normalizePropertyUid } from '@/lib/monitor';
import { newWatchTargets } from '@/lib/monitor/watch-target';
import { describeRegistryAlert, type RegistryInboxEventType } from '@/lib/monitor/inbox';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import ActivityTab from './ActivityTab';
import LandingPage from './LandingPage';
import PropertyDetailModal from './PropertyDetailModal';
import SearchTab from './SearchTab';
import ShareTab from './ShareTab';
import TutorialModal from './TutorialModal';
import WatchlistTab from './WatchlistTab';

export type AppTab = 'search' | 'share' | 'watchlist' | 'activity';

type SavedAlert = Pick<AlertItem, 'id' | 'propertyId' | 'kind' | 'read' | 'createdAt' | 'observedAt'> & {
  eventType?: RegistryInboxEventType;
  purposeCode?: string | null;
};

function toInboxAlerts(notifications: SavedAlert[], catalog: RegistryProperty[]): AlertItem[] {
  const allPropMap = new Map<string, RegistryProperty>();
  for (const item of catalog) {
    allPropMap.set(item.id, item);
    const uid = normalizePropertyUid(item.registryUniqueNo);
    if (uid) allPropMap.set(uid, item);
  }
  return notifications.map(n => {
    const uid = normalizePropertyUid(n.propertyId) || n.propertyId;
    const property = allPropMap.get(n.propertyId) || allPropMap.get(uid);
    const title = property
      ? `${property.buildingName}${property.unitName ? ` ${property.unitName}` : ''}`
      : `고유번호 ${uid}`;
    return { ...n, title, ...describeRegistryAlert(n.kind, n.eventType, n.purposeCode) };
  });
}

function decodeRegistryCatalog(data: { properties?: any[]; documents: any[] }) {
  const properties: RegistryProperty[] = (data.properties || []).map((p: any) => ({
    id: p.id,
    registryUniqueNo: p.registry_unique_no || p.id.replace(/^iros:/, ''),
    address: p.address || '',
    buildingName: p.building_name || p.location_name || '등록 부동산',
    unitName: p.unit_name || '',
    propertyType: p.property_type || '집합건물',
    areaText: p.area_text || '',
    structure: p.structure || '',
  }));

  const documents: RegistryDocumentItem[] = data.documents.map((d: any) => ({
    id: d.id,
    propertyId: d.property_id,
    issuedAt: d.issued_at || d.created_at,
    createdAt: d.created_at,
    ownerMasked: d.owner_masked || '미확인',
    ownershipCause: d.ownership_cause || '',
    mortgageAmount: d.mortgage_amount ?? null,
    creditor: d.creditor || '',
    rankLabel: d.rank_label || '',
    riskFlags: [],
    pdfUrl: d.has_pdf ? `/api/documents/${d.id}/file` : null,
    originalFilename: `${d.property_id}.pdf`,
    source: 'supabase',
    uploadedByMe: Boolean(d.uploaded_by_me),
  }));

  return { properties, documents };
}

interface UserInfo {
  id: string;
  email: string;
}

const LOCAL_STATE_KEY = 'deunggiro-v2-state';
const LANDING_SEEN_KEY = 'deunggiro-landing-seen';

export default function DeunggiroApp({
  initialTab = 'search',
  initialShowLanding = false,
}: {
  initialTab?: AppTab;
  initialShowLanding?: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<AppTab>(initialTab);
  const [showLanding, setShowLanding] = useState(initialShowLanding);
  const [supabaseConfigured, setSupabaseConfigured] = useState(false);
  const [canManageMonitor, setCanManageMonitor] = useState(false);
  const [user, setUser] = useState<UserInfo | null>(null);

  const [properties, setProperties] = useState<RegistryProperty[]>([]);
  const [documents, setDocuments] = useState<RegistryDocumentItem[]>([]);
  const [watchlist, setWatchlist] = useState<WatchItem[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [catalogSearching, setCatalogSearching] = useState(false);
  const catalogSearchSeq = useRef(0);
  const [watchBusy, setWatchBusy] = useState(false);
  const [checkingMonitoring, setCheckingMonitoring] = useState(false);
  const [testActionBusy, setTestActionBusy] = useState(false);
  const [autoRunTestCounter, setAutoRunTestCounter] = useState(0);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialNewSignup, setTutorialNewSignup] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [demoDrawerOpen, setDemoDrawerOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [inboxCursor, setInboxCursor] = useState<string | null>(null);
  const [loadingOlderAlerts, setLoadingOlderAlerts] = useState(false);
  const [focusWatchUid, setFocusWatchUid] = useState<string | null>(null);
  const loadedOlderAlerts = useRef(false);
  const inboxAccount = useRef<string | null>(null);
  const [renewingAlerts, setRenewingAlerts] = useState(false);
  const [accountBalance, setAccountBalance] = useState<number | null>(null);
  const [pointLedger, setPointLedger] = useState<PointLedgerItem[]>([]);
  const [viewedDocIds, setViewedDocIds] = useState<string[]>([]);
  const [dailyViewTracker, setDailyViewTracker] = useState<{ dateKey: string; count: number }>(() => ({
    dateKey: getKstDateKey(),
    count: 0,
  }));
  const [checkRound, setCheckRound] = useState(0);

  // Property detail modal & new-tab PDF opening state
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(null);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  // Close account dropdown on outside click
  useEffect(() => {
    if (!accountMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [accountMenuOpen]);

  const [demoEnabled, setDemoEnabled] = useState(false);
  const [inboxUnavailable, setInboxUnavailable] = useState(false);
  const inboxVersion = useRef(0);

  // Load local demo state
  useEffect(() => {
    try {
      if (window.localStorage.getItem(LANDING_SEEN_KEY) === '1') {
        setShowLanding(false);
      }
    } catch { /* optional browser preference */ }
  }, []);

  useEffect(() => {
    if (!demoEnabled) return;
    try {
      const raw = window.localStorage.getItem(LOCAL_STATE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.watchlist)) setWatchlist(parsed.watchlist);
      if (Array.isArray(parsed.alerts)) setAlerts(parsed.alerts);
      if (Array.isArray(parsed.pointLedger) && parsed.pointLedger.length > 0) setPointLedger(parsed.pointLedger);
      if (Array.isArray(parsed.viewedDocIds)) setViewedDocIds(parsed.viewedDocIds);
      if (parsed.dailyViewTracker && parsed.dailyViewTracker.dateKey === getKstDateKey()) {
        setDailyViewTracker({
          dateKey: parsed.dailyViewTracker.dateKey,
          count: Number(parsed.dailyViewTracker.count) || 0,
        });
      }
      if (typeof parsed.checkRound === 'number') setCheckRound(parsed.checkRound);
    } catch {
      // ignore storage failures
    }
  }, [demoEnabled]);

  // Persist local demo state
  useEffect(() => {
    if (!demoEnabled || supabaseConfigured || user) return;
    try {
      window.localStorage.setItem(
        LOCAL_STATE_KEY,
        JSON.stringify({ watchlist, alerts, pointLedger, viewedDocIds, dailyViewTracker, checkRound }),
      );
    } catch {
      // ignore storage failures
    }
  }, [demoEnabled, supabaseConfigured, user, watchlist, alerts, pointLedger, viewedDocIds, dailyViewTracker, checkRound]);

  // Only read saved first-party data. An inbox refresh must never initiate a registry lookup.
  const refreshInbox = useCallback(async (account: string, catalog: RegistryProperty[]) => {
    const version = ++inboxVersion.current;
    try {
      const response = await fetch('/api/monitor/notifications', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      if (version !== inboxVersion.current) return false;
      if (!response.ok || data?.userId !== account || !Array.isArray(data.notifications) || !Array.isArray(data.monitorStates)) {
        setInboxUnavailable(true);
        return false;
      }
      const page = toInboxAlerts(data.notifications, catalog);
      const firstCursor = typeof data.nextCursor === 'string' ? data.nextCursor : null;
      setAlerts(prev => {
        if (!loadedOlderAlerts.current) return page;
        const ids = new Set(page.map(item => item.id));
        return [...page, ...prev.filter(item => !ids.has(item.id))];
      });
      if (!loadedOlderAlerts.current) setInboxCursor(firstCursor);
      const states = new Map<string, {
        lastStatus: string; lastAttemptAt: string; lastSuccessAt: string | null;
        hasOpenApplication: boolean; hasCompletedEvent: boolean;
      }>(data.monitorStates.map((state: { targetId: string }) => [state.targetId, state]));
      setWatchlist(prev => prev.map(row => {
        const state = states.get(row.targetId);
        if (!state) return row;
        return {
          ...row,
          status: state.lastStatus !== 'ok' ? 'failed' : state.hasOpenApplication ? 'received'
            : state.hasCompletedEvent ? 'completed' : 'normal',
          lastCheckedAt: state.lastAttemptAt, lastSuccessAt: state.lastSuccessAt,
          needsUpdate: state.hasCompletedEvent,
        };
      }));
      setInboxUnavailable(false);
      return true;
    } catch {
      if (version === inboxVersion.current) setInboxUnavailable(true);
      return false;
    }
  }, []);

  const hydrateFromServer = useCallback(async () => {
    try {
      const [sessionRes, docsRes, pointsRes] = await Promise.all([
        fetch('/api/session', { cache: 'no-store' }),
        fetch('/api/documents', { cache: 'no-store' }),
        fetch('/api/points', { cache: 'no-store' }),
      ]);

      const sessionData = await sessionRes.json().catch(() => null);
      const docsData = await docsRes.json().catch(() => null);
      const pointsData = await pointsRes.json().catch(() => null);

      if (!sessionRes.ok || typeof sessionData?.configured !== 'boolean') {
        showToast('로그인 상태를 확인하지 못했어요. 새로고침해 주세요.');
        return false;
      }
      const configured = sessionData.configured;
      setDemoEnabled(!configured);
      setSupabaseConfigured(configured);
      setCanManageMonitor(Boolean(sessionData?.canManageMonitor));
      const nextAccount = sessionData?.user?.id || null;
      if (inboxAccount.current !== nextAccount) {
        inboxAccount.current = nextAccount;
        catalogSearchSeq.current++;
        setCatalogSearching(false);
        setProperties([]);
        setDocuments([]);
        inboxVersion.current++;
        loadedOlderAlerts.current = false;
        setInboxCursor(null);
        setLoadingOlderAlerts(false);
        setAlerts([]);
        setAccountBalance(null);
        setPointLedger([]);
      }
      setUser(sessionData?.user || null);

      if (configured && !sessionData?.user) {
        router.replace('/login');
        return;
      }

      let catalog: RegistryProperty[] = [];
      if (docsData?.configured && Array.isArray(docsData.documents)) {
        const { properties: dbProps, documents: dbDocs } = decodeRegistryCatalog(docsData);

        // properties 테이블에 행이 누락된 공유 문서(RLS 미적용 등)가 있어도 화면에 표시되도록 보정
        const propMap = new Map<string, RegistryProperty>();
        for (const p of dbProps) propMap.set(p.id, p);
        for (const d of dbDocs) {
          if (!propMap.has(d.propertyId)) {
            const uniqueNo = d.propertyId.replace(/^iros:/, '');
            propMap.set(d.propertyId, {
              id: d.propertyId,
              registryUniqueNo: uniqueNo,
              address: '공유 목록에 상세 주소 정보가 없어요',
              buildingName: `등기 대상 (${uniqueNo})`,
              unitName: '',
              propertyType: '집합건물',
              areaText: '',
              structure: '',
            });
          }
        }

        catalog = Array.from(propMap.values());
        setProperties(catalog);
        setDocuments(dbDocs);
      }

      if (configured && sessionData?.user) {
        // 이미 로그인된 사용자는 랜딩 페이지를 건너뛰고 바로 서비스로 진입
        setShowLanding(false);
        try {
          window.localStorage.setItem(LANDING_SEEN_KEY, '1');
        } catch {
          // ignore
        }
        // 첫 가입/첫 로그인 회원이면 튜토리얼 자동 1회 표시
        try {
          const seenKey = `deunggiro-tutorial-seen:${sessionData.user.id}`;
          if (!window.localStorage.getItem(seenKey)) {
            window.localStorage.setItem(seenKey, '1');
            setTutorialNewSignup(true);
            setTutorialOpen(true);
          }
        } catch {
          // ignore
        }

        const watchRes = await fetch('/api/watchlist', { cache: 'no-store' });
        const watchData = await watchRes.json().catch(() => null);
        if (!watchRes.ok || !Array.isArray(watchData?.items)) {
          showToast('관리 목록을 불러오지 못했어요.');
          return false;
        }
        setWatchlist(prev => {
          const saved = new Map(prev.map(row => [row.targetId, row]));
          return watchData.items.map((row: WatchItem) => ({
            status: 'normal', lastCheckedAt: null, lastSuccessAt: null, needsUpdate: false,
            ...saved.get(row.targetId), ...row,
          }));
        });
        const loaded = await refreshInbox(sessionData.user.id, catalog);

        if (pointsRes.ok && pointsData?.configured && Number.isSafeInteger(pointsData.balance) && Array.isArray(pointsData.ledger)) {
          setAccountBalance(pointsData.balance);
          setPointLedger(pointsData.ledger);
          setDailyViewTracker({ dateKey: getKstDateKey(), count: Number(pointsData.dailyViewsUsed) || 0 });
        }
        return loaded;
      }
      setPointLedger([]);
      return true;
    } catch {
      return false;
    } finally {
      setInitialLoading(false);
    }
  }, [router, refreshInbox, showToast]);

  useEffect(() => {
    void hydrateFromServer();
  }, [hydrateFromServer]);

  useEffect(() => {
    if (!user?.id || !supabaseConfigured || initialLoading) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') void refreshInbox(user.id, properties);
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user?.id, supabaseConfigured, initialLoading, properties, refreshInbox]);

  const pointsBalance = useMemo(
    () => accountBalance ?? pointLedger.reduce((sum, item) => sum + item.delta, 0),
    [accountBalance, pointLedger],
  );

  const unreadAlertCount = useMemo(
    () => alerts.filter((a) => !a.read).length,
    [alerts],
  );

  const addLocalLedger = useCallback(
    (delta: number, reason: PointLedgerItem['reason'], note: string, refId?: string) => {
      if (delta === 0) return;
      setPointLedger((prev) => [
        {
          id: `pt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          delta,
          reason,
          refId,
          note,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    },
    [],
  );

  function handleOpenPdfNewTab(property: RegistryProperty, doc: RegistryDocumentItem) {
    const alreadyViewed = viewedDocIds.includes(doc.id);
    const todayKey = getKstDateKey();
    const todayCountBefore = dailyViewTracker.dateKey === todayKey ? dailyViewTracker.count : 0;

    // 실제 새 탭 열기는 <a href="...?view=1" target="_blank">가 팝업 차단 없이 직접 수행한다.
    if (doc.source === 'supabase' && doc.pdfUrl?.startsWith('/api/documents/')) {
      if (!doc.uploadedByMe && !alreadyViewed) {
        const charge = calculatePdfViewCharge(todayCountBefore, false);
        setViewedDocIds((prev) => [...prev, doc.id]);
        setDailyViewTracker({ dateKey: todayKey, count: charge.usedTodayAfter });
        if (charge.cost > 0) {
          showToast(`오늘 무료 조회(${POINTS_CONFIG.dailyFreeViews}회)를 모두 사용해 -${charge.cost}${POINTS_CONFIG.unit}가 차감됩니다.`);
        } else {
          showToast(`오늘 무료 조회 ${charge.usedTodayAfter}/${POINTS_CONFIG.dailyFreeViews}회 사용`);
        }
      }
      setTimeout(() => {
        void hydrateFromServer();
      }, 1500);
      return;
    }

    if (!doc.pdfUrl) {
      showToast('표시할 PDF 파일이 없어요.');
      return;
    }
    if (!doc.uploadedByMe && !alreadyViewed) {
      const charge = calculatePdfViewCharge(todayCountBefore, false);
      setViewedDocIds((prev) => [...prev, doc.id]);
      setDailyViewTracker({ dateKey: todayKey, count: charge.usedTodayAfter });
      if (charge.cost > 0) {
        addLocalLedger(-charge.cost, 'document_view', `${property.buildingName} PDF 조회 (일 무료 초과)`, doc.id);
        showToast(`오늘 무료 조회(${POINTS_CONFIG.dailyFreeViews}회)를 모두 사용해 -${charge.cost}${POINTS_CONFIG.unit}가 차감되었어요.`);
      } else {
        showToast(`오늘 무료 조회 ${charge.usedTodayAfter}/${POINTS_CONFIG.dailyFreeViews}회 사용`);
      }
    }
  }

  async function handleToggleWatch(property: RegistryProperty) {
    if (!user && !demoEnabled) return;
    const uid = normalizePropertyUid(property.registryUniqueNo);
    const saved = watchlist.find(w => w.targetId === property.id || (uid !== null && normalizePropertyUid(w.targetId) === uid));
    const nextWatched = !saved;


    if (supabaseConfigured && user) {
      setWatchBusy(true);
      try {
        const res = await fetch('/api/watchlist', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetId: saved?.targetId ?? property.id, watched: nextWatched }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          showToast(data?.message || '관심 물건 변경에 실패했어요.');
          return;
        }
        await hydrateFromServer();
        const cost = Number(data?.pointsCharged) || 0;
        if (!nextWatched) showToast(`${property.buildingName} 변동 알림을 해제했어요.`);
        else showToast(`${property.buildingName}을 관심 물건으로 등록했어요.${cost > 0 ? ` (-${cost}P)` : ''}`);
        return;
      } catch {
        showToast('네트워크 오류가 발생했어요.');
        return;
      } finally {
        setWatchBusy(false);
      }
    }

    if (nextWatched) {
      setWatchlist((prev) => [
        {
          targetId: property.id,
          memo: '',
          notifyChannel: 'in_app',
          createdAt: new Date().toISOString(),
          status: 'normal',
          lastCheckedAt: null,
          lastSuccessAt: null,
          needsUpdate: false,
        },
        ...prev,
      ]);
      const { totalCost } = calculateWatchlistCharge(watchlist.length, 1);
      if (totalCost > 0) addLocalLedger(-totalCost, 'monitor_subscribe', '관심 물건 추가 등록', property.id);
      showToast(`${property.buildingName}을 관심 물건으로 등록했어요.${totalCost > 0 ? ` (-${totalCost}P)` : ''}`);
    } else {
      setWatchlist((prev) => prev.filter((w) => w.targetId !== (saved?.targetId ?? property.id)));
      showToast(`${property.buildingName} 변동 알림을 해제했어요.`);
    }
  }

  async function handleRemoveWatch(targetId: string) {
    if (supabaseConfigured && user) {
      const response = await fetch('/api/watchlist', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId, watched: false }),
      }).catch(() => null);
      if (!response?.ok) {
        showToast('관심 등록을 해제하지 못했어요. 다시 시도해 주세요.');
        return;
      }
    }
    setWatchlist((prev) => prev.filter((w) => w.targetId !== targetId));
    showToast('관리 목록에서 해제했어요.');
  }

  function handleUpdateWatchMeta(
    targetId: string,
    patch: { memo?: string; notifyChannel?: 'in_app' | 'kakao' | 'sms' },
    persist = true,
  ) {
    const current = watchlist.find((w) => w.targetId === targetId);
    setWatchlist((prev) => prev.map((w) => (w.targetId === targetId ? { ...w, ...patch } : w)));
    if (persist && supabaseConfigured && user) {
      void fetch('/api/watchlist', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetId,
          memo: patch.memo ?? current?.memo ?? '',
        }),
      }).catch(() => null).then(response => {
        if (!response?.ok) showToast('메모를 저장하지 못했어요. 목록을 다시 확인해 주세요.');
      });
    }
  }

  async function handleBulkAddWatch(entries: Array<{ targetId: string; memo: string }>) {
    if (!user && !demoEnabled) return false;
    const uniqueNew = newWatchTargets(entries, watchlist);
    if (!uniqueNew) {
      showToast('고유번호 14자리와 등록 수량(최대 500건)을 확인해 주세요.');
      return false;
    }
    if (!uniqueNew.length) {
      showToast('이미 모두 관리 목록에 등록되어 있어요.');
      return true;
    }
    if (supabaseConfigured && user) {
      const response = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: uniqueNew }),
      }).catch(() => null);
      const data = await response?.json().catch(() => null);
      if (!response?.ok || typeof data?.added !== 'number') {
        showToast(data?.message || '일괄 등록 결과를 확인하지 못했어요. 목록을 다시 확인해 주세요.');
        return false;
      }
      await hydrateFromServer();
      const cost = Number(data.pointsCharged) || 0;
      showToast(`${data.added}건을 새로 등록했어요.${cost > 0 ? ` (-${cost}P)` : ''}`);
      return true;
    }

    const now = new Date().toISOString();
    setWatchlist((prev) => [
      ...uniqueNew.map((e) => ({
        targetId: e.targetId,
        memo: e.memo,
        notifyChannel: 'in_app' as const,
        createdAt: now,
        status: 'normal' as const,
        lastCheckedAt: null,
        lastSuccessAt: null,
        needsUpdate: false,
      })),
      ...prev,
    ]);
    const { totalCost } = calculateWatchlistCharge(watchlist.length, uniqueNew.length);
    if (totalCost > 0) addLocalLedger(-totalCost, 'monitor_subscribe', '관심 물건 일괄 등록');
    showToast(`${uniqueNew.length}건의 관심 물건을 등록했어요.${totalCost > 0 ? ` (-${totalCost}P)` : ''}`);
    return true;
  }

  function handleDocumentsPublished(
    items: Array<{ property: RegistryProperty; document: RegistryDocumentItem; points: number }>,
  ) {
    setProperties((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      for (const item of items) map.set(item.property.id, item.property);
      return Array.from(map.values());
    });
    setDocuments((prev) => [...items.map((i) => i.document), ...prev]);

    const totalPoints = items.reduce((sum, i) => sum + i.points, 0);
    const rewardedCount = items.filter((i) => i.points > 0).length;
    if (totalPoints > 0) {
      addLocalLedger(
        totalPoints,
        'upload_reward',
        rewardedCount === 1
          ? `${items.find((i) => i.points > 0)!.property.buildingName} 최신 등기 PDF 공유`
          : `최신 등기 PDF ${rewardedCount}건 공유`,
      );
    }

    // Uploading another document is not evidence that an observed case was resolved.
    if (supabaseConfigured && user) void hydrateFromServer();

    if (totalPoints > 0) {
      showToast(`등기 PDF ${items.length}건 공유 완료! (최신 ${rewardedCount}건 +${totalPoints.toLocaleString('ko-KR')}${POINTS_CONFIG.unit} 적립)`);
    } else {
      showToast(`등기 PDF ${items.length}건 이력 등록 완료 (기존보다 이전 시점 등기는 포인트 미적립)`);
    }
  }

  async function handleRunMonitoringCheck() {
    if ((!user && !demoEnabled) || watchlist.length === 0) return;
    if (supabaseConfigured && user) {
      setCheckingMonitoring(true);
      try {
        const loaded = await hydrateFromServer();
        showToast(loaded ? '저장된 변동 확인 내역을 불러왔어요.' : '변동 확인 내역을 불러오지 못했어요.');
      } finally {
        setCheckingMonitoring(false);
      }
      return;
    }
    const now = new Date().toISOString();
    const nextRound = checkRound + 1;
    setCheckRound(nextRound);

    const propMap = new Map(properties.map((p) => [p.id, p]));
    const newAlerts: AlertItem[] = [];

    // Compute demo alerts synchronously. React can defer or replay updater callbacks.
    setWatchlist(
      watchlist.map((item, idx) => {
        // 첫 번째 회차: 기준 상태 확인
        if (nextRound === 1) {
          return { ...item, status: 'normal', lastCheckedAt: now, lastSuccessAt: now };
        }
        // 두 번째 회차: 첫 번째 물건에 등기신청 접수 감지
        if (nextRound % 3 === 2 && idx === 0) {
          const prop = propMap.get(item.targetId);
          const title = prop ? `${prop.buildingName}${prop.unitName ? ` ${prop.unitName}` : ''}` : item.targetId;
          newAlerts.push({
            id: `alert-${now}-${item.targetId}-received`,
            propertyId: item.targetId,
            title,
            kind: 'received',
            message: '새로운 등기신청 접수가 감지되었습니다. (근저당권 설정 또는 권리 변동 가능성 확인 필요)',
            createdAt: now,
            read: false,
          });
          return { ...item, status: 'received', lastCheckedAt: now, lastSuccessAt: now };
        }
        // 세 번째 회차: 등기 완료 & PDF 갱신 필요
        if (nextRound % 3 === 0 && idx === 0) {
          const prop = propMap.get(item.targetId);
          const title = prop ? `${prop.buildingName}${prop.unitName ? ` ${prop.unitName}` : ''}` : item.targetId;
          newAlerts.push({
            id: `alert-${now}-${item.targetId}-completed`,
            propertyId: item.targetId,
            title,
            kind: 'completed',
            message: '등기 처리가 완료되었습니다. 최신 등기부등본 PDF를 확인해 권리관계를 갱신하세요.',
            createdAt: now,
            read: false,
          });
          return { ...item, status: 'completed', needsUpdate: true, lastCheckedAt: now, lastSuccessAt: now };
        }
        return { ...item, lastCheckedAt: now, lastSuccessAt: now };
      }),
    );

    if (newAlerts.length > 0) {
      setAlerts((prev) => [...newAlerts, ...prev]);
      showToast(`변동 확인 완료 · 새로운 변동 알림 ${newAlerts.length}건이 도착했어요.`);
    } else {
      showToast(`${watchlist.length}건 변동 확인 완료 · 현재까지 새 변동이 없어요.`);
    }
  }

  const selectedProperty = useMemo(
    () => (selectedPropertyId ? properties.find((p) => p.id === selectedPropertyId) || null : null),
    [selectedPropertyId, properties],
  );

  const selectedPropertyDocs = useMemo(() => {
    if (!selectedPropertyId) return [];
    return documents
      .filter((d) => d.propertyId === selectedPropertyId)
      .sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || ''));
  }, [selectedPropertyId, documents]);

  const selectedWatchItem = useMemo(() => {
    const uid = selectedProperty && normalizePropertyUid(selectedProperty.registryUniqueNo);
    return selectedPropertyId ? watchlist.find(w =>
      w.targetId === selectedPropertyId || (uid && normalizePropertyUid(w.targetId) === uid)) || null : null;
  }, [selectedPropertyId, selectedProperty, watchlist]);
  const closePropertyDetail = useCallback(() => setSelectedPropertyId(null), []);

  async function handleRenewAlerts(expectedCount: number, targetId?: string) {
    if (!supabaseConfigured || !user || renewingAlerts) return;
    const amount = expectedCount * POINTS_CONFIG.monitorCost;
    if (!window.confirm(`${expectedCount}건을 30일 연장하려면 ${amount.toLocaleString('ko-KR')}P를 사용합니다. 연장할까요?`)) return;
    setRenewingAlerts(true);
    try {
      const response = await fetch('/api/watchlist/renew', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedCount, targetId }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        showToast(result?.message || '알림을 연장하지 못했어요.');
        return;
      }
      await hydrateFromServer();
      showToast(`${result.renewed}건의 알림을 30일 연장했어요. (-${result.pointsCharged}P)`);
    } catch {
      showToast('응답을 받지 못했어요. 다시 요청하기 전에 목록을 새로고침해 주세요.');
    } finally { setRenewingAlerts(false); }
  }

  async function handleLoadOlderAlerts() {
    if (!user || !inboxCursor || loadingOlderAlerts) return;
    const account = user.id;
    setLoadingOlderAlerts(true);
    try {
      const response = await fetch('/api/monitor/notifications?' + new URLSearchParams({ before: inboxCursor }), {
        cache: 'no-store', signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (inboxAccount.current !== account) return;
      if (!response.ok || data.userId !== account || !Array.isArray(data.notifications)) throw new Error('inbox unavailable');
      const items = toInboxAlerts(data.notifications, properties);
      loadedOlderAlerts.current = true;
      setAlerts(prev => {
        const ids = new Set(prev.map(item => item.id));
        return [...prev, ...items.filter(item => !ids.has(item.id))];
      });
      setInboxCursor(typeof data.nextCursor === 'string' ? data.nextCursor : null);
    } catch {
      if (inboxAccount.current === account) showToast('이전 알림을 불러오지 못했어요.');
    } finally {
      if (inboxAccount.current === account) setLoadingOlderAlerts(false);
    }
  }

  async function loadCatalogSearch(query: string, account: string) {
    const response = await fetch('/api/documents/search?' + new URLSearchParams({ q: query }), {
      cache: 'no-store', signal: AbortSignal.timeout(12000),
    });
    const data = await response.json();
    if (inboxAccount.current !== account) return null;
    if (!response.ok || !Array.isArray(data?.properties) || !Array.isArray(data?.documents)) {
      throw new Error(data?.message || '공유 등기 목록을 검색하지 못했어요.');
    }
    return decodeRegistryCatalog(data);
  }

  function mergeCatalog(data: ReturnType<typeof decodeRegistryCatalog>) {
    setProperties(previous => {
      const merged = new Map(previous.map(property => [property.id, property]));
      for (const item of data.properties) merged.set(item.id, item);
      return [...merged.values()];
    });
    setDocuments(previous => {
      const merged = new Map(previous.map(document => [document.id, document]));
      for (const item of data.documents) if (!merged.has(item.id)) merged.set(item.id, item);
      return [...merged.values()];
    });
  }

  async function handleCatalogSearch(query: string) {
    if (!supabaseConfigured || !user || query.trim().length < 2) return;
    const seq = ++catalogSearchSeq.current;
    setCatalogSearching(true);
    try {
      const found = await loadCatalogSearch(query, user.id);
      if (seq === catalogSearchSeq.current && found) mergeCatalog(found);
    } catch (error) {
      if (seq === catalogSearchSeq.current && inboxAccount.current === user.id) {
        showToast(error instanceof Error ? error.message : '공유 등기를 검색하지 못했어요.');
      }
    } finally {
      if (seq === catalogSearchSeq.current) setCatalogSearching(false);
    }
  }

  async function handleOpenAlertProperty(propertyId: string) {
    const uid = normalizePropertyUid(propertyId) || propertyId;
    const property = properties.find(p => p.id === propertyId || normalizePropertyUid(p.registryUniqueNo) === uid);
    if (property) {
      setSelectedPropertyId(property.id);
      return;
    }
    if (supabaseConfigured && user) {
      try {
        const found = await loadCatalogSearch(uid, user.id);
        if (inboxAccount.current !== user.id) return;
        const match = found?.properties.find(p => p.id === propertyId || normalizePropertyUid(p.registryUniqueNo) === uid);
        if (found && match) {
          mergeCatalog(found);
          setSelectedPropertyId(match.id);
          return;
        }
      } catch {
        if (inboxAccount.current !== user.id) return;
      }
    }
    setFocusWatchUid(uid);
    setTab('watchlist');
  }

  async function handleMarkAllAlertsRead() {
    const ids = alerts.filter(item => !item.read).map(item => item.id);
    if (!ids.length) return;
    const account = user?.id;
    const saved = new Set<string>();
    if (supabaseConfigured && account) {
      for (let offset = 0; offset < ids.length; offset += 100) {
        if (inboxAccount.current !== account) return;
        const chunk = ids.slice(offset, offset + 100);
        const response = await fetch('/api/monitor/notifications', {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk }),
        }).catch(() => null);
        if (inboxAccount.current !== account) return;
        if (!response?.ok) {
          showToast('일부 알림을 읽음 처리하지 못했어요. 다시 시도해 주세요.');
          break;
        }
        for (const id of chunk) saved.add(id);
      }
      inboxVersion.current++;
    } else {
      for (const id of ids) saved.add(id);
    }
    setAlerts(prev => prev.map(item => saved.has(item.id) ? { ...item, read: true } : item));
  }

  function handleTriggerRealSampleUpload() {
    setTab('share');
    setAutoRunTestCounter((c) => c + 1);
  }

  async function handleDeleteTestSamples() {
    if (supabaseConfigured && !user) {
      router.push('/login');
      showToast('예시 PDF를 삭제하려면 먼저 로그인해 주세요.');
      return;
    }

    setTestActionBusy(true);
    try {
      if (supabaseConfigured && user) {
        const res = await fetch('/api/test-samples', { method: 'DELETE' });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          showToast(data?.message || '예시 PDF를 삭제하지 못했어요.');
          return;
        }
        await hydrateFromServer();
        showToast(`예시 PDF ${data.deletedCount ?? 0}건을 Supabase에서 삭제했어요.`);
      } else {
        setProperties((prev) => prev.filter((p) => !isTestSamplePropertyId(p.id)));
        setDocuments((prev) => prev.filter((d) => !isTestSamplePropertyId(d.propertyId)));
        setWatchlist((prev) => prev.filter((w) => !isTestSamplePropertyId(w.targetId)));
        showToast('예시 PDF를 모두 삭제했어요.');
      }
    } finally {
      setTestActionBusy(false);
    }
  }

  async function handleSignOut() {
    const supabase = getSupabaseBrowserClient();
    if (supabase) await supabase.auth.signOut();
    inboxVersion.current++;
    inboxAccount.current = null;
    catalogSearchSeq.current++;
    setCatalogSearching(false);
    loadedOlderAlerts.current = false;
    setInboxCursor(null);
    setLoadingOlderAlerts(false);
    setAccountBalance(null);
    setUser(null);
    setCanManageMonitor(false);
    setWatchlist([]);
    setAlerts([]);
    setPointLedger([]);
    try {
      window.localStorage.removeItem(LANDING_SEEN_KEY);
      document.cookie = 'deunggiro_entered=; path=/; max-age=0; samesite=lax';
    } catch {
      // ignore
    }
    if (supabaseConfigured) {
      router.replace('/login');
      router.refresh();
      return;
    }
    showToast('로그아웃했어요.');
  }

  function enterWorkspace() {
    try {
      window.localStorage.setItem(LANDING_SEEN_KEY, '1');
      document.cookie = 'deunggiro_entered=1; path=/; max-age=31536000; samesite=lax';
    } catch {
      // ignore
    }
    setShowLanding(false);
  }

  const isAnyLoading = initialLoading || testActionBusy || watchBusy || checkingMonitoring || openingDocId !== null;

  const hasTestSamples = useMemo(
    () => properties.some((p) => isTestSamplePropertyId(p.id)),
    [properties],
  );

  const userInitial = useMemo(() => {
    if (!user?.email) return 'U';
    return user.email.trim().charAt(0).toUpperCase() || 'U';
  }, [user]);

  if (showLanding && !user) {
    return (
      <LandingPage
        requireAuth={supabaseConfigured}
        onStartApp={() => enterWorkspace()}
        onStartSignup={() => router.push('/register')}
        onStartLogin={() => router.push('/login')}
      />
    );
  }

  return (
    <div className="app-shell">
      {isAnyLoading && <div className="global-progress-bar" role="progressbar" aria-label="작업 처리 중" />}
      <header className="gnb">
        <div className="gnb-inner">
          <div className="gnb-left">
            <button type="button" className="brand-wordmark" onClick={() => setTab('search')} aria-label="등기로 홈">
              <span className="brand-symbol-wrap" aria-hidden="true">
                <img src="/assets/images/app_icon_light.png" width={30} height={30} alt="" />
              </span>
              <span className="brand-mark-text">등기로</span>
            </button>

            <nav className="gnb-nav" aria-label="주요 메뉴">
              <button
                type="button"
                className={`gnb-tab ${tab === 'search' ? 'is-active' : ''}`}
                onClick={() => setTab('search')}
              >
                등기 검색
              </button>
              <button
                type="button"
                className={`gnb-tab ${tab === 'watchlist' ? 'is-active' : ''}`}
                onClick={() => { setFocusWatchUid(null); setTab('watchlist'); }}
              >
                내 관리 물건
                {watchlist.length > 0 && <span className="gnb-tab-count tabular">{watchlist.length}</span>}
              </button>
              <button
                type="button"
                className={`gnb-tab ${tab === 'activity' ? 'is-active' : ''}`}
                onClick={() => setTab('activity')}
              >
                알림
                {unreadAlertCount > 0 && (
                  <span className="gnb-tab-dot" aria-label={`읽지 않은 알림 ${unreadAlertCount}건`} />
                )}
              </button>
            </nav>
          </div>

          <div className="gnb-right">
            {user ? (
              <>
                <button
                  type="button"
                  className="gnb-points-btn tabular"
                  onClick={() => setTab('activity')}
                  title="포인트 내역 보기"
                >
                  {pointsBalance.toLocaleString('ko-KR')}{POINTS_CONFIG.unit}
                </button>

                <div className="account-dropdown-wrap" ref={accountMenuRef}>
                  <button
                    type="button"
                    className="avatar-btn"
                    aria-expanded={accountMenuOpen}
                    aria-haspopup="menu"
                    aria-label="계정 메뉴"
                    onClick={() => setAccountMenuOpen((v) => !v)}
                  >
                    {userInitial}
                  </button>
                  {accountMenuOpen && (
                    <div className="account-dropdown" role="menu">
                      <div className="account-dropdown-head">
                        <span className="account-dropdown-email">{user.email}</span>
                        <span className="account-dropdown-points tabular">
                          보유 {pointsBalance.toLocaleString('ko-KR')}{POINTS_CONFIG.unit}
                        </span>
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        className="account-dropdown-item"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          setTab('activity');
                        }}
                      >
                        알림 · 포인트 내역
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="account-dropdown-item"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          setTutorialNewSignup(false);
                          setTutorialOpen(true);
                        }}
                      >
                        서비스 이용 가이드
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="account-dropdown-item is-danger"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          void handleSignOut();
                        }}
                      >
                        로그아웃
                      </button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="gnb-help-ghost"
                  onClick={() => {
                    setTutorialNewSignup(false);
                    setTutorialOpen(true);
                  }}
                  title="서비스 이용 가이드"
                  aria-label="서비스 이용 가이드"
                >
                  ?
                </button>
                <button
                  type="button"
                  className="gnb-login-btn"
                  onClick={() => router.push('/login')}
                >
                  로그인
                </button>
              </>
            )}

            <button
              type="button"
              className="gnb-cta-btn"
              onClick={() => setTab('share')}
            >
              등기 공유하기
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        {tab === 'search' && (
          <SearchTab
            properties={properties}
            documents={documents}
            watchlist={watchlist}
            initialLoading={initialLoading || catalogSearching}
            onQuerySubmitted={handleCatalogSearch}
            onOpenDetail={(prop) => setSelectedPropertyId(prop.id)}
            onToggleWatch={handleToggleWatch}
            onGoShare={() => setTab('share')}
            onRegisterUid={(targetId) => {
              if (!user && !demoEnabled) {
                router.push('/login');
                return Promise.resolve(false);
              }
              return handleBulkAddWatch([{ targetId, memo: '' }]);
            }}
            onGoWatchlist={() => { setFocusWatchUid(null); setTab('watchlist'); }}
          />
        )}
        {tab === 'share' && (
          <ShareTab
            isLoggedIn={Boolean(user)}
            supabaseConfigured={supabaseConfigured}
            autoRunTestCounter={autoRunTestCounter}
            onRequireLogin={() => router.push('/login')}
            onDocumentsPublished={handleDocumentsPublished}
            onToast={showToast}
          />
        )}
        {user && inboxUnavailable && (tab === 'watchlist' || tab === 'activity') && (
          <p role="alert" className="page-container">최근 알림과 확인 상태를 불러오지 못했습니다. 표시된 내역이 최신이 아닐 수 있습니다.</p>
        )}
        {tab === 'watchlist' && (
          <WatchlistTab
            isLoggedIn={Boolean(user)}
            properties={properties}
            documents={documents}
            watchlist={watchlist}
            canManageMonitor={canManageMonitor}
            usesSavedMonitoring={Boolean(supabaseConfigured && user)}
            checkingMonitoring={checkingMonitoring}
            renewingAlerts={renewingAlerts}
            onRenewAlerts={handleRenewAlerts}
            focusPropertyUid={focusWatchUid}
            onOpenDetail={(prop) => setSelectedPropertyId(prop.id)}
            onRemoveWatch={handleRemoveWatch}
            onUpdateWatchMeta={handleUpdateWatchMeta}
            onBulkAddWatch={handleBulkAddWatch}
            onRunMonitoringCheck={handleRunMonitoringCheck}
            onRequireLogin={() => router.push('/login')}
            onGoSearch={() => setTab('search')}
          />
        )}
        {tab === 'activity' && (
          <ActivityTab
            isLoggedIn={Boolean(user)}
            alerts={alerts}
            pointsBalance={pointsBalance}
            pointLedger={pointLedger}
            dailyViewsUsed={dailyViewTracker.dateKey === getKstDateKey() ? dailyViewTracker.count : 0}
            watchlistCount={watchlist.length}
            hasOlderAlerts={Boolean(inboxCursor)}
            loadingOlderAlerts={loadingOlderAlerts}
            onLoadOlderAlerts={handleLoadOlderAlerts}
            onOpenAlertProperty={handleOpenAlertProperty}
            onMarkAllAlertsRead={handleMarkAllAlertsRead}
            onRequireLogin={() => router.push('/login')}
            onGoShare={() => setTab('share')}
            onGoWatchlist={() => { setFocusWatchUid(null); setTab('watchlist'); }}
          />
        )}
      </main>

      {/* Isolated Demo Data Management Floating Tool */}
      <div className="demo-float-wrap">
        {demoDrawerOpen && (
          <div className="demo-float-popover" role="dialog" aria-label="데모 데이터 관리">
            <div className="demo-float-head">
              <strong>데모 데이터 관리</strong>
              <button
                type="button"
                className="btn-icon"
                style={{ width: 26, height: 26, fontSize: 16 }}
                onClick={() => setDemoDrawerOpen(false)}
                aria-label="닫기"
              >
                ×
              </button>
            </div>
            <p className="demo-float-desc">
              대법원 양식 예시 PDF 10건을 실제 파싱·등록 파이프라인으로 올리거나 일괄 삭제합니다.
            </p>
            <div className="demo-float-actions">
              <button
                type="button"
                className="btn btn-soft btn-sm btn-block"
                disabled={testActionBusy}
                onClick={() => {
                  setDemoDrawerOpen(false);
                  handleTriggerRealSampleUpload();
                }}
              >
                예시 PDF 10건 올리기
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm btn-block"
                disabled={testActionBusy || !hasTestSamples}
                onClick={() => {
                  setDemoDrawerOpen(false);
                  void handleDeleteTestSamples();
                }}
              >
                {testActionBusy ? '삭제 중...' : '예시 PDF 삭제하기'}
              </button>
              {watchlist.length > 0 && !(supabaseConfigured && user) && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-block"
                  onClick={() => {
                    setDemoDrawerOpen(false);
                    void handleRunMonitoringCheck();
                  }}
                >
                  변동 확인 시뮬레이션 실행
                </button>
              )}
            </div>
          </div>
        )}
        <button
          type="button"
          className="demo-float-trigger"
          aria-expanded={demoDrawerOpen}
          onClick={() => setDemoDrawerOpen((v) => !v)}
        >
          데모 데이터 관리
        </button>
      </div>

      <PropertyDetailModal
        open={selectedProperty !== null}
        property={selectedProperty}
        documents={selectedPropertyDocs}
        isWatched={Boolean(selectedWatchItem)}
        watchItem={selectedWatchItem}
        openingDocId={openingDocId}
        watchBusy={watchBusy}
        onOpenPdfNewWindow={handleOpenPdfNewTab}
        onToggleWatch={handleToggleWatch}
        onSummaryOpened={() => { void hydrateFromServer(); }}
        onClose={closePropertyDetail}
      />

      <TutorialModal
        open={tutorialOpen}
        isNewSignup={tutorialNewSignup}
        onClose={() => setTutorialOpen(false)}
        onGoTab={(nextTab) => setTab(nextTab)}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
