'use client';

import { useState } from 'react';

import {
  formatKstDateTime,
  type AlertItem,
  type PointLedgerItem,
} from '@/lib/demo-catalog';
import { formatPoints, POINT_REASON_LABELS, POINTS_CONFIG } from '@/lib/points-config';

interface ActivityTabProps {
  isLoggedIn: boolean;
  alerts: AlertItem[];
  pointsBalance: number;
  pointLedger: PointLedgerItem[];
  dailyViewsUsed: number;
  watchlistCount: number;
  hasOlderAlerts: boolean;
  loadingOlderAlerts: boolean;
  onLoadOlderAlerts: () => void;
  onOpenAlertProperty: (id: string) => void;
  onMarkAllAlertsRead: () => void;
  onRequireLogin: () => void;
  onGoShare: () => void;
  onGoWatchlist: () => void;
}

export default function ActivityTab({
  isLoggedIn,
  alerts,
  pointsBalance,
  pointLedger,
  dailyViewsUsed,
  watchlistCount,
  hasOlderAlerts,
  loadingOlderAlerts,
  onLoadOlderAlerts,
  onOpenAlertProperty,
  onMarkAllAlertsRead,
  onRequireLogin,
  onGoShare,
  onGoWatchlist,
}: ActivityTabProps) {
  const unreadCount = alerts.filter((a) => !a.read).length;
  const freeViewsRemaining = Math.max(0, POINTS_CONFIG.dailyFreeViews - dailyViewsUsed);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const visibleAlerts = unreadOnly ? alerts.filter(a => !a.read) : alerts;

  return (
    <div className="page-container">
      <section className="page-head">
        <div>
          <h1>알림 & 포인트</h1>
          <p>관심 부동산의 등기변동 알림과 등기 공유·열람 포인트 내역을 확인하세요.</p>
        </div>
      </section>

      <div className="activity-grid">
        <section className="card-panel">
          <div className="panel-head">
            <div>
              <h2>등기변동 알림</h2>
              <p className="cell-sub">불러온 알림 중 읽지 않은 알림 {unreadCount}건</p>
            </div>
            {unreadCount > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onMarkAllAlertsRead}>
                표시된 알림 모두 읽음
              </button>
            )}
          </div>

          {alerts.length > 0 && (
            <label className="cell-sub">
              <input type="checkbox" checked={unreadOnly} onChange={e => setUnreadOnly(e.target.checked)} /> 읽지 않은 알림만 보기
            </label>
          )}
          {visibleAlerts.length === 0 ? (
            <div className="empty-inline">
              <p>{unreadOnly ? '불러온 알림 중 읽지 않은 알림이 없어요.' : '아직 받은 등기신청 알림이 없어요.'}</p>
              <button type="button" className="btn btn-soft btn-sm" onClick={onGoWatchlist}>
                내 관리 물건에서 변동 확인하기
              </button>
            </div>
          ) : (
            <ul className="timeline-list">
              {visibleAlerts.map((alert) => (
                <li key={alert.id} className={`timeline-item ${alert.read ? '' : 'is-unread'}`}>
                  <div className="timeline-top">
                    <span className={`badge ${alert.kind === 'completed' ? 'badge-warning' : 'badge-info'}`}>
                      {alert.label || (alert.kind === 'completed' ? '등기 처리 완료' : '신청 접수')}
                    </span>
                    <small className="cell-sub">{formatKstDateTime(alert.observedAt || alert.createdAt)}</small>
                  </div>
                  <strong>{alert.title}</strong>
                  <p>{alert.message}</p>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => onOpenAlertProperty(alert.propertyId)}>
                    해당 물건 확인
                  </button>
                </li>
              ))}
            </ul>
          )}
          {hasOlderAlerts && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={loadingOlderAlerts} onClick={onLoadOlderAlerts}>
              {loadingOlderAlerts ? '이전 알림 불러오는 중…' : '이전 알림 더 보기'}
            </button>
          )}
        </section>

        <section className="card-panel">
          <div className="panel-head">
            <div>
              <h2>내 포인트</h2>
              <p className="cell-sub">등기 공유로 적립하고 추가 열람·관심 등록에 사용하세요</p>
            </div>
            {isLoggedIn && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onGoShare}>
                등기 요약 공유 (+{POINTS_CONFIG.uploadReward}{POINTS_CONFIG.unit})
              </button>
            )}
          </div>

          {!isLoggedIn ? (
            <div className="empty-inline">
              <p>
                로그인하면 신규 가입 웰컴 포인트 <strong>+{POINTS_CONFIG.welcomeBonus}{POINTS_CONFIG.unit}</strong>와 등기 공유·열람 내역을 확인할 수 있어요.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={onRequireLogin}>
                로그인 / 회원가입
              </button>
            </div>
          ) : (
            <>
              <div className="points-hero">
                <span className="points-hero-label">보유 포인트</span>
                <strong className="points-hero-value">
                  {pointsBalance.toLocaleString('ko-KR')}{POINTS_CONFIG.unit}
                </strong>
              </div>

              <div className="points-policy-strip">
                <span>최신 등기 요약 공유 <strong>+{POINTS_CONFIG.uploadReward}{POINTS_CONFIG.unit}</strong></span>
                <span>
                  등기 요약 <strong>일 {POINTS_CONFIG.dailyFreeViews}회 무료</strong> (잔여 {freeViewsRemaining}회 · 초과 -{POINTS_CONFIG.viewCost}{POINTS_CONFIG.unit})
                </span>
                <span>
                  관심 물건 <strong>{watchlistCount}건</strong> · 첫 {POINTS_CONFIG.freeWatchlistCount}건 무료 · 추가 알림 30일에 건당 -{POINTS_CONFIG.monitorCost}{POINTS_CONFIG.unit}
                </span>
              </div>

              <ul className="ledger-list">
                {pointLedger.map((entry) => (
                  <li key={entry.id} className="ledger-item">
                    <div>
                      <strong>{POINT_REASON_LABELS[entry.reason] || entry.reason}</strong>
                      <small className="cell-sub">{entry.note} · {formatKstDateTime(entry.createdAt)}</small>
                    </div>
                    <span className={`ledger-delta ${entry.delta >= 0 ? 'is-plus' : 'is-minus'}`}>
                      {formatPoints(entry.delta)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
