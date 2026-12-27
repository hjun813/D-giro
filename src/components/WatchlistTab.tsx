'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  type RegistryDocumentItem,
  type RegistryProperty,
  type WatchItem,
} from '@/lib/demo-catalog';
import { POINTS_CONFIG } from '@/lib/points-config';
import { parseWatchlistBulkText, watchTargetId } from '@/lib/monitor/watch-target';

interface WatchlistTabProps {
  isLoggedIn: boolean;
  focusPropertyUid?: string | null;
  properties: RegistryProperty[];
  documents: RegistryDocumentItem[];
  watchlist: WatchItem[];
  canManageMonitor: boolean;
  usesSavedMonitoring: boolean;
  checkingMonitoring: boolean;
  renewingAlerts: boolean;
  onRenewAlerts: (expectedCount: number, targetId?: string) => void;
  onOpenDetail: (property: RegistryProperty) => void;
  onRemoveWatch: (targetId: string) => void;
  onUpdateWatchMeta: (
    targetId: string,
    patch: { memo?: string; notifyChannel?: 'in_app' | 'kakao' | 'sms' },
    persist?: boolean,
  ) => void;
  onBulkAddWatch: (entries: Array<{ targetId: string; memo: string }>) => Promise<boolean>;
  onRunMonitoringCheck: () => void;
  onRequireLogin: () => void;
  onGoSearch: () => void;
}

const CHANNEL_LABELS: Record<'in_app' | 'kakao' | 'sms', string> = {
  in_app: '앱 내 알림',
  kakao: '카카오 알림톡',
  sms: '문자(SMS)',
};

function cleanDisplayAddress(address: string, buildingName: string): string {
  if (!address) return '';
  const baseName = buildingName.split(' ')[0]?.trim();
  if (baseName && baseName.length >= 2 && address.includes(baseName)) {
    return address.replace(baseName, '').replace(/\s+/g, ' ').trim();
  }
  return address;
}

function formatCompactDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mm = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${y}.${m}.${d} ${hh}:${mm}`;
}

export default function WatchlistTab({
  isLoggedIn,
  focusPropertyUid,
  properties,
  documents,
  watchlist,
  canManageMonitor,
  usesSavedMonitoring,
  checkingMonitoring,
  renewingAlerts,
  onRenewAlerts,
  onOpenDetail,
  onRemoveWatch,
  onUpdateWatchMeta,
  onBulkAddWatch,
  onRunMonitoringCheck,
  onRequireLogin,
  onGoSearch,
}: WatchlistTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'changed' | 'needs_update' | 'normal'>('all');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState('');

  useEffect(() => {
    if (!focusPropertyUid) return;
    setSearch(focusPropertyUid);
    setStatusFilter('all');
  }, [focusPropertyUid]);


  const propMap = useMemo(() => new Map(properties.map((p) => [p.id, p])), [properties]);
  const bulkEstimate = useMemo(() => {
    if (!bulkOpen || !bulkText.trim()) return null;
    const parsed = parseWatchlistBulkText(bulkText);
    if (parsed.ok === false) return null;
    const existing = new Set(watchlist.map(item =>
      watchTargetId(item.targetId) ?? watchTargetId(propMap.get(item.targetId)?.registryUniqueNo),
    ).filter(Boolean));
    const added = parsed.entries.filter(item => !existing.has(item.targetId)).length;
    const free = watchlist.some(item => item.alertPlan !== 'paid') ? 0 : POINTS_CONFIG.freeWatchlistCount;
    return Math.max(0, added - free) * POINTS_CONFIG.monitorCost;
  }, [bulkOpen, bulkText, watchlist, propMap]);

  const paused = (item: WatchItem) => item.alertPlan === 'paid' && Number.isFinite(Date.parse(item.alertPaidUntil || ''))
    && Date.parse(item.alertPaidUntil || '') <= Date.now();
  const pausedCount = watchlist.filter(paused).length;

  const latestDocMap = useMemo(() => {
    const map = new Map<string, RegistryDocumentItem>();
    for (const doc of documents) {
      const existing = map.get(doc.propertyId);
      if (!existing || (doc.issuedAt || '') > (existing.issuedAt || '')) {
        map.set(doc.propertyId, doc);
      }
    }
    return map;
  }, [documents]);

  const counts = useMemo(() => {
    let changed = 0;
    let needsUpdate = 0;
    let normal = 0;
    for (const item of watchlist) {
      if (item.status === 'received' || item.status === 'completed') changed += 1;
      if (item.needsUpdate) needsUpdate += 1;
      if (item.status === 'normal' && item.lastSuccessAt) normal += 1;
    }
    return { total: watchlist.length, changed, needsUpdate, normal };
  }, [watchlist]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return watchlist.filter((item) => {
      if (statusFilter === 'changed' && item.status !== 'received' && item.status !== 'completed') return false;
      if (statusFilter === 'needs_update' && !item.needsUpdate) return false;
      if (statusFilter === 'normal' && (item.status !== 'normal' || !item.lastSuccessAt)) return false;
      if (!q) return true;
      const prop = propMap.get(item.targetId);
      const uid = watchTargetId(q);
      if (uid && (watchTargetId(item.targetId) === uid || watchTargetId(prop?.registryUniqueNo) === uid)) return true;
      const hay = [
        item.targetId,
        item.memo,
        prop?.address || '',
        prop?.buildingName || '',
        prop?.unitName || '',
        prop?.registryUniqueNo || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [watchlist, statusFilter, search, propMap]);

  function handleOpenBulk() {
    if (!isLoggedIn && usesSavedMonitoring) {
      onRequireLogin();
      return;
    }
    setBulkOpen((v) => !v);
  }

  async function handleBulkSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const parsed = parseWatchlistBulkText(bulkText);
    if (parsed.ok === false) {
      setBulkError(parsed.message);
      return;
    }
    setBulkError('');
    const { entries } = parsed;

    if (entries.length > 0) {
      setSubmitting(true);
      try {
        if (await onBulkAddWatch(entries)) {
          setBulkText('');
          setBulkOpen(false);
        }
      } finally {
        setSubmitting(false);
      }
    }
  }

  return (
    <div className="page-container">
      <section className="wl-header">
        <div>
          <h1 className="wl-title">내 관리 물건</h1>
          <p className="wl-subtitle">
            {usesSavedMonitoring
              ? '관리자가 확인한 신청사건을 기준으로 앱에서 알려드려요. 자동 조회는 준비 중이며 일부 사건은 조회되지 않을 수 있어요.'
              : '체험 모드입니다. 변동 확인과 알림에는 예시 데이터를 사용해요.'}
          </p>
        </div>

        {(watchlist.length > 0 || canManageMonitor) && (
          <div className="wl-header-actions">
            {canManageMonitor && (
              <Link href="/admin/monitor" className="btn btn-secondary btn-sm">
                조회 결과 등록
              </Link>
            )}
            {watchlist.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm wl-refresh-btn"
                  disabled={checkingMonitoring}
                  onClick={onRunMonitoringCheck}
                >
                  <svg
                    className={checkingMonitoring ? 'icon-spin' : ''}
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                    <path d="M21 3v5h-5" />
                  </svg>
                  <span>{checkingMonitoring ? '확인 중...' : usesSavedMonitoring ? '확인 내역 새로고침' : '지금 변동 확인'}</span>
                </button>
                <button type="button" className="btn btn-soft btn-sm" onClick={handleOpenBulk}>
                  + 고유번호 일괄 등록
                </button>
              </>
            )}
          </div>
        )}
      </section>

      {/* Compact Summary / Filter Strip */}
      <section className="wl-summary-strip" role="tablist" aria-label="관리 물건 상태 필터">
        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'all'}
          className={`wl-stat-cell ${statusFilter === 'all' ? 'is-active' : ''}`}
          onClick={() => setStatusFilter('all')}
        >
          <span className="wl-stat-label">전체 관리 물건</span>
          <strong className={`wl-stat-value tabular ${counts.total > 0 ? 'tone-default' : 'tone-zero'}`}>
            {counts.total}건
          </strong>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'changed'}
          className={`wl-stat-cell ${statusFilter === 'changed' ? 'is-active' : ''}`}
          onClick={() => setStatusFilter('changed')}
        >
          <span className="wl-stat-label">변동 감지</span>
          <strong className={`wl-stat-value tabular ${counts.changed > 0 ? 'tone-alert' : 'tone-zero'}`}>
            {counts.changed}건
          </strong>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'needs_update'}
          className={`wl-stat-cell ${statusFilter === 'needs_update' ? 'is-active' : ''}`}
          onClick={() => setStatusFilter('needs_update')}
        >
          <span className="wl-stat-label">등기 확인 필요</span>
          <strong className={`wl-stat-value tabular ${counts.needsUpdate > 0 ? 'tone-warning' : 'tone-zero'}`}>
            {counts.needsUpdate}건
          </strong>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'normal'}
          className={`wl-stat-cell ${statusFilter === 'normal' ? 'is-active' : ''}`}
          onClick={() => setStatusFilter('normal')}
        >
          <span className="wl-stat-label">변동 미감지</span>
          <strong className={`wl-stat-value tabular ${counts.normal > 0 ? 'tone-safe' : 'tone-zero'}`}>
            {counts.normal}건
          </strong>
        </button>
      </section>

      {pausedCount > 0 && (
        <section className="card-panel bulk-box" aria-label="만료된 알림">
          <div className="bulk-box-head">
            <h3>알림이 멈춘 물건 {pausedCount}건</h3>
            <p>관심 목록과 메모는 그대로예요. 포인트로 연장하면 30일간 다시 앱 알림을 받을 수 있어요.</p>
          </div>
          <button type="button" className="btn btn-soft btn-sm" disabled={renewingAlerts}
            onClick={() => onRenewAlerts(pausedCount)}>
            {pausedCount}건 연장 · {(pausedCount * POINTS_CONFIG.monitorCost).toLocaleString('ko-KR')}P
          </button>
        </section>
      )}

      {bulkOpen && (
        <form className="card-panel bulk-box" onSubmit={handleBulkSubmit}>
          <div className="bulk-box-head">
            <h3>고유번호 일괄 등록</h3>
            <p>한 줄에 하나씩 `부동산 고유번호, 메모` 형식으로 붙여넣어 주세요. (최대 500건)</p>
          </div>
          <textarea
            disabled={submitting}
            rows={4}
            value={bulkText}
            onChange={(e) => { setBulkText(e.target.value); setBulkError(''); }}
            aria-label="일괄 등록할 부동산 고유번호와 메모"
            aria-invalid={Boolean(bulkError)}
            aria-describedby={bulkError ? 'watchlist-bulk-error' : undefined}
            placeholder={'1146-2024-001001, 강남 담보 #1\n1150-2024-001002, 반포 전세집'}
          />
          {bulkError && <p id="watchlist-bulk-error" role="alert">{bulkError}</p>}
          {bulkEstimate !== null && <p>예상 차감: {bulkEstimate.toLocaleString('ko-KR')}P</p>}
          <div className="bulk-box-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBulkOpen(false)}>
              취소
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? '저장 중…' : '일괄 등록하기'}
            </button>
          </div>
        </form>
      )}

      {watchlist.length === 0 ? (
        <div className="empty-state-card wl-empty-card">
          <div className="empty-state-icon" aria-hidden="true">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              <path d="M4 2C2.8 3.7 2 5.7 2 8" />
              <path d="M22 8c0-2.3-.8-4.3-2-6" />
            </svg>
          </div>
          <h3>아직 관리 중인 물건이 없어요</h3>
          <p>
            등기 검색에서 주소와 동·호수를 확인하거나 부동산 고유번호로 등록하세요.
          </p>
          <div className="wl-empty-actions">
            <button type="button" className="btn btn-primary empty-state-cta" onClick={onGoSearch}>
              등기 검색에서 물건 추가
            </button>
            <button
              type="button"
              className="btn btn-secondary empty-state-cta"
              onClick={handleOpenBulk}
            >
              고유번호 일괄 등록
            </button>
          </div>
          <span className="wl-empty-caption tabular">
            첫 관심 물건 무료 · 추가 알림 30일에 건당 30P
          </span>
        </div>
      ) : (
        <section className="card-panel wl-table-card">
          <div className="table-toolbar">
            <input
              type="search"
              className="table-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="관리 목록 내 주소, 건물명, 고유번호, 메모 검색"
            />
            <span className="result-count tabular">
              표시 중 <strong>{filtered.length}</strong> / {watchlist.length}건
            </span>
          </div>

          <div className="table-wrap">
            <table className="data-table wl-table">
              <thead>
                <tr>
                  <th className="col-property">부동산 / 고유번호</th>
                  <th className="col-memo">관리 메모</th>
                  <th className="col-doc">최신 등본</th>
                  <th className="col-status">변동 상태</th>
                  <th className="col-channel">알림 채널</th>
                  <th className="col-actions align-right">관리</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const prop = propMap.get(item.targetId);
                  const latestDoc = latestDocMap.get(item.targetId);
                  const displayAddr = prop ? cleanDisplayAddress(prop.address, prop.buildingName) : '';
                  const uniqueNo = prop?.registryUniqueNo || item.targetId.replace(/^iros:/, '');
                  const lastCheckedStr = formatCompactDateTime(item.lastSuccessAt);
                  const latestIssuedStr = formatCompactDateTime(latestDoc?.issuedAt);

                  return (
                    <tr key={item.targetId}>
                      <td className="col-property">
                        <div className="wl-prop-title">
                          {prop ? `${prop.buildingName}${prop.unitName ? ` ${prop.unitName}` : ''}` : item.targetId}
                        </div>
                        {displayAddr && <div className="wl-prop-addr">{displayAddr}</div>}
                        <div className="wl-prop-uid tabular">{uniqueNo}</div>
                      </td>

                      <td className="col-memo">
                        <div className="wl-memo-wrap">
                          <input
                            type="text"
                            className="wl-memo-input"
                            maxLength={120}
                            value={item.memo}
                            placeholder="메모 입력 (예: 내 전세집)"
                            onChange={(e) => onUpdateWatchMeta(item.targetId, { memo: e.target.value }, false)}
                            onBlur={(e) => onUpdateWatchMeta(item.targetId, { memo: e.target.value }, true)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                (e.currentTarget as HTMLInputElement).blur();
                              }
                            }}
                          />
                          <svg
                            className="wl-memo-pencil"
                            width="13"
                            height="13"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                          </svg>
                        </div>
                      </td>

                      <td className="col-doc">
                        {latestDoc ? (
                          <div className="wl-doc-cell">
                            <span className="wl-doc-date tabular">{latestIssuedStr || '-'}</span>
                            {item.needsUpdate && <span className="badge badge-warning">갱신 필요</span>}
                          </div>
                        ) : (
                          <span className="wl-muted-nowrap">공유 등기 없음</span>
                        )}
                      </td>

                      <td className="col-status">
                        <div className="wl-status-cell">
                          {item.status === 'received' && <span className="badge badge-danger">신청사건 확인</span>}
                          {item.status === 'completed' && <span className="badge badge-danger">등기 완료</span>}
                          {item.status === 'failed' && <span className="badge badge-warning">조회 실패</span>}
                          {item.status === 'normal' && (item.lastSuccessAt
                            ? <span className="badge badge-success">변동 미감지</span>
                            : <span className="badge badge-neutral">확인 대기</span>)}
                          <span className="wl-status-sub tabular">
                            {lastCheckedStr ? `마지막 성공 ${lastCheckedStr}` : '성공 이력 없음'}
                          </span>
                        </div>
                      </td>

                      <td className="col-channel">
                        <div className="wl-select-wrap">
                          <select
                            className="wl-channel-select"
                            disabled={usesSavedMonitoring}
                            value={usesSavedMonitoring ? 'in_app' : item.notifyChannel}
                            aria-label="알림 채널 선택"
                            onChange={(e) =>
                              onUpdateWatchMeta(item.targetId, {
                                notifyChannel: e.target.value as 'in_app' | 'kakao' | 'sms',
                              })
                            }
                          >
                            {(['in_app', 'kakao', 'sms'] as const).filter(ch => !usesSavedMonitoring || ch === 'in_app').map((ch) => (
                              <option key={ch} value={ch}>
                                {CHANNEL_LABELS[ch]}
                              </option>
                            ))}
                          </select>
                          <svg
                            className="wl-select-chevron"
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="m6 9 6 6 6-6" />
                          </svg>
                        </div>
                        {item.alertPlan === 'paid' && (paused(item) ? (
                          <button type="button" className="btn btn-soft btn-sm" disabled={renewingAlerts}
                            onClick={() => onRenewAlerts(1, item.targetId)}>30일 연장 · {POINTS_CONFIG.monitorCost}P</button>
                        ) : (
                          <small className="cell-sub">{formatCompactDateTime(item.alertPaidUntil)}까지</small>
                        ))}
                      </td>

                      <td className="col-actions align-right">
                        <div className="wl-row-actions">
                          {prop && (
                            <button type="button" className="wl-btn-detail" onClick={() => onOpenDetail(prop)}>
                              상세
                            </button>
                          )}
                          <button type="button" className="wl-btn-remove" onClick={() => onRemoveWatch(item.targetId)}>
                            해제
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
