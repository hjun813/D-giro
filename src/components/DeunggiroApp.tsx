'use client';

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
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import ActivityTab from './ActivityTab';
import AuthModal from './AuthModal';
import LandingPage from './LandingPage';
import PropertyDetailModal from './PropertyDetailModal';
import SearchTab from './SearchTab';
import ShareTab from './ShareTab';
import TutorialModal from './TutorialModal';
import WatchlistTab from './WatchlistTab';

export type AppTab = 'search' | 'share' | 'watchlist' | 'activity';

interface UserInfo {
  id: string;
  email: string;
}

const LOCAL_STATE_KEY = 'deunggiro-v2-state';
const LANDING_SEEN_KEY = 'deunggiro-landing-seen';

export default function DeunggiroApp({
  initialTab = 'search',
  initialAuthModal = null,
  initialShowLanding = false,
}: {
  initialTab?: AppTab;
  initialAuthModal?: 'login' | 'register' | null;
  initialShowLanding?: boolean;
}) {
  const [tab, setTab] = useState<AppTab>(initialTab);
  const [showLanding, setShowLanding] = useState(initialShowLanding);
  const [supabaseConfigured, setSupabaseConfigured] = useState(false);
  const [canManageMonitor, setCanManageMonitor] = useState(false);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authModal, setAuthModal] = useState<'login' | 'register' | null>(initialAuthModal);

  const [properties, setProperties] = useState<RegistryProperty[]>([]);
  const [documents, setDocuments] = useState<RegistryDocumentItem[]>([]);
  const [watchlist, setWatchlist] = useState<WatchItem[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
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

  // Load local demo state
  useEffect(() => {
    try {
      if (window.localStorage.getItem(LANDING_SEEN_KEY) === '1') {
        setShowLanding(false);
      }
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
  }, []);

  // Persist local demo state
  useEffect(() => {
    if (supabaseConfigured && user) return;
    try {
      window.localStorage.setItem(
        LOCAL_STATE_KEY,
        JSON.stringify({ watchlist, alerts, pointLedger, viewedDocIds, dailyViewTracker, checkRound }),
      );
    } catch {
      // ignore storage failures
    }
  }, [supabaseConfigured, user, watchlist, alerts, pointLedger, viewedDocIds, dailyViewTracker, checkRound]);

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

      const configured = Boolean(sessionData?.configured);
      setSupabaseConfigured(configured);
      setCanManageMonitor(Boolean(sessionData?.canManageMonitor));
      setUser(sessionData?.user || null);

      if (docsData?.configured && Array.isArray(docsData.documents)) {
        const dbProps: RegistryProperty[] = (docsData.properties || []).map((p: any) => ({
          id: p.id,
          registryUniqueNo: p.registry_unique_no || p.id.replace(/^iros:/, ''),
          address: p.address || '',
          buildingName: p.building_name || p.location_name || '등록 부동산',
          unitName: p.unit_name || '',
          propertyType: p.property_type || '집합건물',
          areaText: p.area_text || '',
          structure: p.structure || '',
        }));

        const dbDocs: RegistryDocumentItem[] = docsData.documents.map((d: any) => ({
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

        // properties 테이블에 행이 누락된 공유 문서(RLS 미적용 등)가 있어도 화면에 표시되도록 보정
        const propMap = new Map<string, RegistryProperty>();
        for (const p of dbProps) propMap.set(p.id, p);
        for (const d of dbDocs) {
          if (!propMap.has(d.propertyId)) {
            const uniqueNo = d.propertyId.replace(/^iros:/, '');
            propMap.set(d.propertyId, {
              id: d.propertyId,
              registryUniqueNo: uniqueNo,
              address: '상세 주소는 PDF 원문에서 확인하세요',
              buildingName: `등기 대상 (${uniqueNo})`,
              unitName: '',
              propertyType: '집합건물',
              areaText: '',
              structure: '',
            });
          }
        }

        setProperties(Array.from(propMap.values()));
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

        const [watchRes, monitorRes] = await Promise.all([
          fetch('/api/watchlist', { cache: 'no-store' }),
          fetch('/api/monitor/notifications', { cache: 'no-store' }),
        ]);
        const watchData = await watchRes.json().catch(() => null);
        const monitorData = await monitorRes.json().catch(() => null);

        const stateByTarget = new Map<string, any>();
        if (Array.isArray(monitorData?.monitorStates)) {
          for (const st of monitorData.monitorStates) {
            stateByTarget.set(st.targetId, st);
          }
        }

        if (Array.isArray(monitorData?.notifications)) {
          const allPropMap = new Map<string, RegistryProperty>();
          if (Array.isArray(docsData?.properties)) {
            for (const p of docsData.properties) {
              const uid = normalizePropertyUid(p.registry_unique_no || p.id.replace(/^iros:/, ''));
              const item: RegistryProperty = {
                id: p.id,
                registryUniqueNo: p.registry_unique_no || p.id.replace(/^iros:/, ''),
                address: p.address || '',
                buildingName: p.building_name || p.location_name || '등록 부동산',
                unitName: p.unit_name || '',
                propertyType: p.property_type || '집합건물',
                areaText: p.area_text || '',
                structure: p.structure || '',
              };
              allPropMap.set(p.id, item);
              if (uid) allPropMap.set(uid, item);
            }
          }

          const dbAlerts: AlertItem[] = monitorData.notifications.map((n: any) => {
            const uid = normalizePropertyUid(n.propertyId) || n.propertyId;
            const prop = allPropMap.get(n.propertyId) || allPropMap.get(uid);
            const title = prop
              ? `${prop.buildingName}${prop.unitName ? ` ${prop.unitName}` : ''} (${uid})`
              : `고유번호 ${uid}`;
            return {
              id: n.id,
              propertyId: n.propertyId,
              title,
              kind: n.kind === 'completed' ? 'completed' : 'received',
              message:
                n.kind === 'completed'
                  ? '등기 처리가 완료되었습니다. 최신 등기부등본 PDF를 확인해 주세요.'
                  : '새로운 등기신청 접수가 감지되었습니다. 권리 변동 여부를 확인해 주세요.',
              createdAt: n.createdAt,
              read: Boolean(n.read),
            };
          });
          setAlerts(dbAlerts);
        }

        if (Array.isArray(watchData?.items)) {
          setWatchlist((prev) => {
            const prevMap = new Map(prev.map((w) => [w.targetId, w]));
            return watchData.items.map((row: any) => {
              const existing = monitorRes.ok ? undefined : prevMap.get(row.targetId);
              const st = stateByTarget.get(row.targetId);
              let derivedStatus: WatchItem['status'] = existing?.status ?? 'normal';
              if (st) {
                if (st.lastStatus && st.lastStatus !== 'ok') {
                  derivedStatus = 'failed';
                } else if (st.hasCompletedEvent) {
                  derivedStatus = 'completed';
                } else if (st.hasOpenApplication) {
                  derivedStatus = 'received';
                }
              }

              return {
                targetId: row.targetId,
                memo: row.memo || existing?.memo || '',
                notifyChannel: row.notifyChannel || existing?.notifyChannel || 'in_app',
                createdAt: row.createdAt || new Date().toISOString(),
                status: derivedStatus,
                lastCheckedAt: st?.lastAttemptAt || existing?.lastCheckedAt || null,
                lastSuccessAt: st?.lastSuccessAt || existing?.lastSuccessAt || null,
                needsUpdate: st?.hasCompletedEvent ?? existing?.needsUpdate ?? false,
              };
            });
          });
        }

        if (pointsData?.configured && Array.isArray(pointsData.ledger) && !pointsData.migrationPending) {
          setPointLedger([
            ...pointsData.ledger,
            {
              id: 'welcome-server',
              delta: POINTS_CONFIG.welcomeBonus,
              reason: 'welcome',
              note: '회원 가입 웰컴 포인트',
              createdAt: sessionData.user.created_at || new Date().toISOString(),
            },
          ]);
        }
        return monitorRes.ok;
      }
      setPointLedger([]);
      return true;
    } catch {
      return false;
    } finally {
      setInitialLoading(false);
    }
  }, []);

  useEffect(() => {
    void hydrateFromServer();
  }, [hydrateFromServer]);

  const pointsBalance = useMemo(
    () => pointLedger.reduce((sum, item) => sum + item.delta, 0),
    [pointLedger],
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

  async function handleOpenPdfNewTab(property: RegistryProperty, doc: RegistryDocumentItem) {
    const alreadyViewed = viewedDocIds.includes(doc.id);
    const todayKey = getKstDateKey();
    const todayCountBefore = dailyViewTracker.dateKey === todayKey ? dailyViewTracker.count : 0;

    if (doc.source === 'supabase' && doc.pdfUrl?.startsWith('/api/documents/')) {
      setOpeningDocId(doc.id);
      // 비동기 응답 전 동기적으로 새 탭을 열어 팝업 차단 회피
      const popup = window.open('', '_blank');
      if (popup) {
        popup.document.title = `${property.buildingName} 등기부등본 불러오는 중...`;
        popup.document.body.innerHTML =
          '<div style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;color:#334155;">등기부등본 PDF를 불러오는 중입니다...</div>';
      }

      try {
        const res = await fetch(doc.pdfUrl, { cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.url) {
          popup?.close();
          showToast(data?.message || 'PDF를 열람할 수 없어요.');
          return;
        }
        if (popup && !popup.closed) {
          popup.location.href = data.url;
        } else {
          window.open(data.url, '_blank', 'noopener,noreferrer');
        }
        if (!doc.uploadedByMe && !alreadyViewed) {
          const usedToday = typeof data.dailyViewsUsed === 'number' ? data.dailyViewsUsed : todayCountBefore + 1;
          const cost = typeof data.pointsCharged === 'number'
            ? data.pointsCharged
            : calculatePdfViewCharge(todayCountBefore, false).cost;

          setViewedDocIds((prev) => [...prev, doc.id]);
          setDailyViewTracker({ dateKey: todayKey, count: usedToday });
          if (cost > 0) {
            addLocalLedger(-cost, 'document_view', `${property.buildingName} PDF 조회 (일 무료 초과)`, doc.id);
            showToast(`오늘 무료 조회(${POINTS_CONFIG.dailyFreeViews}회)를 모두 사용해 -${cost}${POINTS_CONFIG.unit}가 차감되었어요.`);
          } else {
            showToast(`오늘 무료 조회 ${usedToday}/${POINTS_CONFIG.dailyFreeViews}회 사용`);
          }
        }
      } catch {
        popup?.close();
        showToast('PDF 열람 링크를 불러오지 못했어요.');
      } finally {
        setOpeningDocId(null);
      }
      return;
    }

    // Demo or local blob PDF: 새 탭으로 즉시 열람
    if (!doc.pdfUrl) {
      showToast('표시할 PDF 파일이 없어요.');
      return;
    }
    window.open(doc.pdfUrl, '_blank', 'noopener,noreferrer');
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
    const exists = watchlist.some((w) => w.targetId === property.id);
    const nextWatched = !exists;
    const charge = nextWatched ? calculateWatchlistCharge(watchlist.length, 1) : { freeCount: 0, paidCount: 0, totalCost: 0 };

    if (supabaseConfigured && user) {
      setWatchBusy(true);
      try {
        const res = await fetch('/api/watchlist', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetId: property.id, watched: nextWatched }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          showToast(data?.message || '관심 물건 변경에 실패했어요.');
          return;
        }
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
      if (charge.totalCost > 0) {
        addLocalLedger(
          -charge.totalCost,
          'monitor_subscribe',
          `${property.buildingName} 변동 알림 추가 구독 (월 ${POINTS_CONFIG.monitorCost}${POINTS_CONFIG.unit})`,
          property.id,
        );
        showToast(`${property.buildingName} 변동 알림을 켰어요. (-${charge.totalCost}${POINTS_CONFIG.unit} / 월)`);
      } else {
        showToast(`${property.buildingName} 변동 알림을 무료로 켰어요. (단건 무료 혜택)`);
      }
    } else {
      setWatchlist((prev) => prev.filter((w) => w.targetId !== property.id));
      showToast(`${property.buildingName} 변동 알림을 해제했어요.`);
    }
  }

  async function handleRemoveWatch(targetId: string) {
    if (supabaseConfigured && user) {
      await fetch('/api/watchlist', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId, watched: false }),
      }).catch(() => {});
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
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetId,
          watched: true,
          memo: patch.memo ?? current?.memo ?? '',
          notifyChannel: patch.notifyChannel ?? current?.notifyChannel ?? 'in_app',
        }),
      }).catch(() => {});
    }
  }

  async function handleBulkAddWatch(entries: Array<{ targetId: string; memo: string }>) {
    const existingSet = new Set(watchlist.map((w) => w.targetId));
    const uniqueNew = entries.filter((e) => !existingSet.has(e.targetId));
    if (uniqueNew.length === 0) {
      showToast('이미 모두 관리 목록에 등록되어 있어요.');
      return;
    }

    const charge = calculateWatchlistCharge(watchlist.length, uniqueNew.length);

    if (supabaseConfigured && user) {
      await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: uniqueNew }),
      }).catch(() => {});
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
    if (charge.totalCost > 0) {
      addLocalLedger(
        -charge.totalCost,
        'monitor_subscribe',
        `변동 알림 ${charge.paidCount}건 추가 구독 (월 건당 ${POINTS_CONFIG.monitorCost}${POINTS_CONFIG.unit})`,
      );
      showToast(
        `${uniqueNew.length}건 일괄 등록 완료 (${charge.freeCount > 0 ? `${charge.freeCount}건 무료 · ` : ''}${charge.paidCount}건 -${charge.totalCost}${POINTS_CONFIG.unit})`,
      );
    } else {
      showToast(`${uniqueNew.length}건의 관리 물건을 무료로 등록했어요.`);
    }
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

    // 갱신 필요 상태였던 관리 물건에 새 문서가 올라오면 갱신 완료 처리
    const updatedIds = new Set(items.map((i) => i.property.id));
    setWatchlist((prev) =>
      prev.map((w) => (updatedIds.has(w.targetId) ? { ...w, needsUpdate: false, status: 'normal' } : w)),
    );

    if (totalPoints > 0) {
      showToast(`등기 PDF ${items.length}건 공유 완료! (최신 ${rewardedCount}건 +${totalPoints.toLocaleString('ko-KR')}${POINTS_CONFIG.unit} 적립)`);
    } else {
      showToast(`등기 PDF ${items.length}건 이력 등록 완료 (기존보다 이전 시점 등기는 포인트 미적립)`);
    }
  }

  async function handleRunMonitoringCheck() {
    if (watchlist.length === 0) return;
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

    setWatchlist((prev) =>
      prev.map((item, idx) => {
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

  const selectedWatchItem = useMemo(
    () => (selectedPropertyId ? watchlist.find((w) => w.targetId === selectedPropertyId) || null : null),
    [selectedPropertyId, watchlist],
  );

  async function handleMarkAllAlertsRead() {
    setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    if (supabaseConfigured && user) {
      await fetch('/api/monitor/notifications', { method: 'PATCH' }).catch(() => {});
    }
  }

  function handleTriggerRealSampleUpload() {
    setTab('share');
    setAutoRunTestCounter((c) => c + 1);
  }

  async function handleDeleteTestSamples() {
    if (supabaseConfigured && !user) {
      setAuthModal('login');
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
    setUser(null);
    setCanManageMonitor(false);
    setWatchlist([]);
    setAlerts([]);
    setPointLedger([]);
    showToast('로그아웃했어요.');
  }

  function enterWorkspace(openAuth?: 'login' | 'register') {
    try {
      window.localStorage.setItem(LANDING_SEEN_KEY, '1');
      document.cookie = 'deunggiro_entered=1; path=/; max-age=31536000; samesite=lax';
    } catch {
      // ignore
    }
    setShowLanding(false);
    if (openAuth) setAuthModal(openAuth);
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
      <>
        <LandingPage
          onStartApp={() => enterWorkspace()}
          onStartSignup={() => enterWorkspace('register')}
          onStartLogin={() => enterWorkspace('login')}
        />
        <AuthModal
          open={authModal !== null}
          initialMode={authModal || 'login'}
          supabaseConfigured={supabaseConfigured}
          onClose={() => setAuthModal(null)}
          onSuccess={(mode) => {
            enterWorkspace();
            void hydrateFromServer();
            if (mode === 'register') {
              setTutorialNewSignup(true);
              setTutorialOpen(true);
              showToast('회원가입을 환영합니다! 이용 가이드를 확인해 보세요.');
            } else {
              showToast('로그인되었어요.');
            }
          }}
        />
      </>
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
                onClick={() => setTab('watchlist')}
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
                  onClick={() => setAuthModal('login')}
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
            initialLoading={initialLoading}
            onOpenDetail={(prop) => setSelectedPropertyId(prop.id)}
            onToggleWatch={handleToggleWatch}
            onGoShare={() => setTab('share')}
          />
        )}
        {tab === 'share' && (
          <ShareTab
            isLoggedIn={Boolean(user)}
            supabaseConfigured={supabaseConfigured}
            autoRunTestCounter={autoRunTestCounter}
            onRequireLogin={() => setAuthModal('login')}
            onDocumentsPublished={handleDocumentsPublished}
            onToast={showToast}
          />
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
            onOpenDetail={(prop) => setSelectedPropertyId(prop.id)}
            onRemoveWatch={handleRemoveWatch}
            onUpdateWatchMeta={handleUpdateWatchMeta}
            onBulkAddWatch={handleBulkAddWatch}
            onRunMonitoringCheck={handleRunMonitoringCheck}
            onRequireLogin={() => setAuthModal('login')}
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
            onMarkAllAlertsRead={handleMarkAllAlertsRead}
            onRequireLogin={() => setAuthModal('login')}
            onGoShare={() => setTab('share')}
            onGoWatchlist={() => setTab('watchlist')}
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
        openingDocId={openingDocId}
        watchBusy={watchBusy}
        onOpenPdfNewWindow={handleOpenPdfNewTab}
        onToggleWatch={handleToggleWatch}
        onClose={() => setSelectedPropertyId(null)}
      />

      <TutorialModal
        open={tutorialOpen}
        isNewSignup={tutorialNewSignup}
        onClose={() => setTutorialOpen(false)}
        onGoTab={(nextTab) => setTab(nextTab)}
      />

      <AuthModal
        open={authModal !== null}
        initialMode={authModal || 'login'}
        supabaseConfigured={supabaseConfigured}
        onClose={() => setAuthModal(null)}
        onSuccess={(mode) => {
          void hydrateFromServer();
          if (mode === 'register') {
            setTutorialNewSignup(true);
            setTutorialOpen(true);
            showToast('회원가입을 환영합니다! 이용 가이드를 확인해 보세요.');
          } else {
            showToast('로그인되었어요.');
          }
        }}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
