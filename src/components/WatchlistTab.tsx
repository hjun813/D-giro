'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  formatKstDateTime,
  type RegistryDocumentItem,
  type RegistryProperty,
  type WatchItem,
} from '@/lib/demo-catalog';
import { POINTS_CONFIG } from '@/lib/points-config';

interface WatchlistTabProps {
  isLoggedIn: boolean;
  properties: RegistryProperty[];
  documents: RegistryDocumentItem[];
  watchlist: WatchItem[];
  canManageMonitor: boolean;
  usesSavedMonitoring: boolean;
  checkingMonitoring: boolean;
  onOpenDetail: (property: RegistryProperty) => void;
  onRemoveWatch: (targetId: string) => void;
  onUpdateWatchMeta: (
    targetId: string,
    patch: { memo?: string; notifyChannel?: 'in_app' | 'kakao' | 'sms' },
    persist?: boolean,
  ) => void;
  onBulkAddWatch: (entries: Array<{ targetId: string; memo: string }>) => void;
  onRunMonitoringCheck: () => void;
  onRequireLogin: () => void;
  onGoSearch: () => void;
}

const CHANNEL_LABELS: Record<'in_app' | 'kakao' | 'sms', string> = {
  in_app: '앱 내 알림',
  kakao: '카카오 알림톡',
  sms: '문자(SMS)',
};

export default function WatchlistTab({
  isLoggedIn,
  properties,
  documents,
  watchlist,
  canManageMonitor,
  usesSavedMonitoring,
  checkingMonitoring,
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

  const propMap = useMemo(() => new Map(properties.map((p) => [p.id, p])), [properties]);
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

  function handleBulkSubmit(e: React.FormEvent) {
    e.preventDefault();
    const lines = bulkText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const entries = lines.map((line) => {
      const [rawKey, ...rest] = line.split(/[,\t]/);
      const key = rawKey.trim();
      const targetId = key.startsWith('iros:') ? key : `iros:${key}`;
      return { targetId, memo: rest.join(' ').trim() };
    });

    if (entries.length > 0) {
      onBulkAddWatch(entries);
      setBulkText('');
      setBulkOpen(false);
    }
  }

  return (
    <div className="page-container">
      <section className="wl-header">
        <div>
          <h1 className="wl-title">내 관리 물건</h1>
          <p className="wl-subtitle">
            등록한 부동산의 소유권·근저당 등 권리 변동을 자동으로 모니터링해요.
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
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleOpenBulk}>
                  고유번호 일괄 등록
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={checkingMonitoring}
                  onClick={onRunMonitoringCheck}
                >
                  {checkingMonitoring ? (
                    <>
                      <span className="btn-spinner" aria-hidden="true" />
                      <span>확인 중...</span>
                    </>
                  ) : usesSavedMonitoring ? (
                    '확인 내역 새로고침'
                  ) : (
                    '지금 변동 확인'
                  )}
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
          <span className="wl-stat-label">PDF 갱신 필요</span>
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
          <span className="wl-stat-label">변동 없음</span>
          <strong className={`wl-stat-value tabular ${counts.normal > 0 ? 'tone-safe' : 'tone-zero'}`}>
            {counts.normal}건
          </strong>
        </button>
      </section>

      {bulkOpen && (
        <form className="card-panel bulk-box" onSubmit={handleBulkSubmit}>
          <div className="bulk-box-head">
            <h3>고유번호 일괄 등록</h3>
            <p>한 줄에 하나씩 `부동산 고유번호, 메모` 형식으로 붙여넣어 주세요. (최대 500건)</p>
          </div>
          <textarea
            rows={4}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={'1146-2024-001001, 강남 담보 #1\n1150-2024-001002, 반포 전세집'}
          />
          <div className="bulk-box-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBulkOpen(false)}>
              취소
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              일괄 등록하기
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
            전세집이나 관심 물건을 등록하면 근저당·압류 등 권리 변동이 생길 때 바로 알려드려요.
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
            {POINTS_CONFIG.freeWatchlistCount}건 무료 · 추가 건당 월 {POINTS_CONFIG.monitorCost}{POINTS_CONFIG.unit}
          </span>
        </div>
      ) : (
        <section className="card-panel">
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
            <table className="data-table">
              <thead>
                <tr>
                  <th>부동산 / 고유번호</th>
                  <th>관리 메모</th>
                  <th>최신 등본</th>
                  <th>변동 상태</th>
                  <th>알림 채널</th>
                  <th className="align-right">관리</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const prop = propMap.get(item.targetId);
                  const latestDoc = latestDocMap.get(item.targetId);
                  return (
                    <tr key={item.targetId}>
                      <td>
                        <div className="cell-strong">
                          {prop ? `${prop.buildingName}${prop.unitName ? ` ${prop.unitName}` : ''}` : item.targetId}
                        </div>
                        <small className="cell-sub tabular">
                          {prop ? `${prop.address} · ${prop.registryUniqueNo}` : '고유번호 직접 등록'}
                        </small>
                      </td>
                      <td>
                        <input
                          type="text"
                          className="inline-memo"
                          value={item.memo}
                          placeholder="메모 (예: 내 전세집)"
                          onChange={(e) => onUpdateWatchMeta(item.targetId, { memo: e.target.value }, false)}
                          onBlur={(e) => onUpdateWatchMeta(item.targetId, { memo: e.target.value }, true)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              (e.currentTarget as HTMLInputElement).blur();
                            }
                          }}
                        />
                      </td>
                      <td>
                        {latestDoc ? (
                          <div>
                            <div className="tabular">{formatKstDateTime(latestDoc.issuedAt)}</div>
                            {item.needsUpdate && <span className="badge badge-warning">PDF 갱신 필요</span>}
                          </div>
                        ) : (
                          <span className="cell-sub">공유 PDF 없음</span>
                        )}
                      </td>
                      <td>
                        {item.status === 'received' && <span className="badge badge-danger">등기신청 접수</span>}
                        {item.status === 'completed' && <span className="badge badge-danger">등기 완료</span>}
                        {item.status === 'failed' && <span className="badge badge-warning">조회 실패</span>}
                        {item.status === 'normal' && (item.lastSuccessAt
                          ? <span className="badge badge-success">변동 없음</span>
                          : <span className="badge badge-neutral">확인 대기</span>)}
                        <div className="cell-sub-sm tabular">확인: {formatKstDateTime(item.lastSuccessAt)}</div>
                      </td>
                      <td>
                        <select
                          className="inline-select"
                          value={item.notifyChannel}
                          aria-label="알림 채널 선택"
                          onChange={(e) =>
                            onUpdateWatchMeta(item.targetId, {
                              notifyChannel: e.target.value as 'in_app' | 'kakao' | 'sms',
                            })
                          }
                        >
                          {(['in_app', 'kakao', 'sms'] as const).map((ch) => (
                            <option key={ch} value={ch}>
                              {CHANNEL_LABELS[ch]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="align-right">
                        <div className="row-actions">
                          {prop && (
                            <button type="button" className="btn btn-soft btn-xs" onClick={() => onOpenDetail(prop)}>
                              상세
                            </button>
                          )}
                          <button type="button" className="btn btn-ghost btn-xs" onClick={() => onRemoveWatch(item.targetId)}>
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
