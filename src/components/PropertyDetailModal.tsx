'use client';

import { useEffect, useState } from 'react';
import {
  formatKstDateTime,
  type RegistryDocumentItem,
  type RegistryProperty,
  type WatchItem,
} from '@/lib/demo-catalog';
import { POINTS_CONFIG } from '@/lib/points-config';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';

interface PropertyDetailModalProps {
  open: boolean;
  property: RegistryProperty | null;
  documents: RegistryDocumentItem[];
  isWatched: boolean;
  watchItem?: WatchItem | null;
  openingDocId: string | null;
  watchBusy: boolean;
  onOpenPdfNewWindow: (property: RegistryProperty, doc: RegistryDocumentItem) => void;
  onToggleWatch: (property: RegistryProperty) => void;
  onSummaryOpened?: () => void;
  onClose: () => void;
}

type ViewedSummary = {
  issuedAt: string | null;
  ownershipCause: string | null;
  mortgageAmount: number | null;
  rankLabel: string | null;
  pointsCharged: number;
  dailyViewsUsed: number;
  dailyFreeViews: number;
};

function cleanDisplayAddress(address: string, buildingName: string): string {
  if (!address) return '상세 주소 정보 없음';
  const baseName = buildingName.split(' ')[0]?.trim();
  if (baseName && baseName.length >= 2 && address.includes(baseName)) {
    return address.replace(baseName, '').replace(/\s+/g, ' ').trim();
  }
  return address;
}

function summarizeRights(doc: RegistryDocumentItem | null): { text: string; tone: 'danger' | 'neutral' | 'clean' } {
  if (!doc) return { text: '공유된 등기 요약 없음', tone: 'neutral' };
  if (doc.source === 'supabase' && !doc.uploadedByMe) return { text: '요약 열람 후 확인', tone: 'neutral' };
  const hasRisk = doc.riskFlags && doc.riskFlags.length > 0;
  const hasMortgage = Boolean(doc.mortgageAmount && doc.mortgageAmount > 0);
  const mortgageLabel = doc.rankLabel || (hasMortgage ? '근저당권 1건' : '');

  if (hasRisk) {
    const riskText = `${doc.riskFlags.join('·')} 감지`;
    return {
      text: mortgageLabel ? `${riskText} · ${mortgageLabel}` : riskText,
      tone: 'danger',
    };
  }
  if (hasMortgage) {
    return { text: `${mortgageLabel}`, tone: 'neutral' };
  }
  return { text: '요약에 표시된 근저당 정보 없음', tone: 'neutral' };
}

export default function PropertyDetailModal({
  open,
  property,
  documents,
  isWatched,
  watchItem,
  openingDocId,
  watchBusy,
  onOpenPdfNewWindow,
  onToggleWatch,
  onSummaryOpened,
  onClose,
}: PropertyDetailModalProps) {
  const [copied, setCopied] = useState(false);
  const [summary, setSummary] = useState<{ propertyId: string; docId: string; data: ViewedSummary } | null>(null);
  const [openingSummary, setOpeningSummary] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<{ propertyId: string; message: string } | null>(null);

  useBodyScrollLock(open);

  useEffect(() => {
    setCopied(false);
    setSummary(null);
    setSummaryError(null);
  }, [open, property?.id]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !property) return null;

  const sortedDocs = [...documents].sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || ''));
  const latestDoc = sortedDocs[0] || null;
  const paidUntil = Date.parse(watchItem?.alertPaidUntil || '');
  const paused = watchItem?.alertPlan === 'paid' && Number.isFinite(paidUntil) && paidUntil <= Date.now();
  const lastVerified = watchItem?.lastSuccessAt;
  const monitorTitle = paused ? '앱 알림 만료' : !lastVerified ? '관심 등록됨 · 첫 정상 확인 대기'
    : watchItem?.status === 'failed' ? '최근 조회 실패'
      : watchItem?.status === 'received' ? '등기신청 사건 확인'
        : watchItem?.status === 'completed' ? '등기 처리 완료 이력' : '마지막 확인에서 변동 미감지';
  const isOpeningLatest = Boolean(latestDoc && openingDocId === latestDoc.id);
  const rights = summarizeRights(latestDoc);
  const displayAddress = cleanDisplayAddress(property.address, property.buildingName);
  const titleSummary = [property.areaText, property.structure].filter(Boolean).join(' · ');

  function getDirectPdfHref(doc: RegistryDocumentItem | null): string | null {
    if (!doc?.pdfUrl) return null;
    if (doc.source === 'supabase' && doc.pdfUrl.startsWith('/api/documents/')) {
      return `${doc.pdfUrl}?view=1`;
    }
    return doc.pdfUrl;
  }

  const latestPdfHref = getDirectPdfHref(latestDoc);

  function canOpenSummary(doc: RegistryDocumentItem) {
    return doc.source === 'supabase' && !doc.uploadedByMe;
  }

  async function openSharedSummary(doc: RegistryDocumentItem) {
    if (openingSummary) return;
    setOpeningSummary(doc.id);
    setSummaryError(null);
    try {
      const response = await fetch('/api/documents/' + encodeURIComponent(doc.id) + '/summary', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok || data.outcome !== 'ok') {
        setSummaryError({ propertyId: doc.propertyId, message: data.message || '등기 요약을 열지 못했어요.' });
        return;
      }
      setSummary({ propertyId: doc.propertyId, docId: doc.id, data });
      onSummaryOpened?.();
    } catch {
      setSummaryError({ propertyId: doc.propertyId, message: '네트워크 문제로 등기 요약을 열지 못했어요.' });
    } finally {
      setOpeningSummary(null);
    }
  }

  async function handleCopyUniqueNo() {
    if (!property?.registryUniqueNo) return;
    try {
      await navigator.clipboard.writeText(property.registryUniqueNo);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-modal-title"
      onClick={onClose}
    >
      <div className="pm-modal" onClick={(e) => e.stopPropagation()}>
        {/* 1. Fixed Header */}
        <header className="pm-header">
          <div className="pm-header-text">
            <div className="pm-header-tags">
              <span className="pm-type-label">{property.propertyType}</span>
              {isWatched && <span className="pm-watch-pill">{paused ? '앱 알림 만료' : '관심 등록됨'}</span>}
            </div>
            <h2 id="detail-modal-title" className="pm-title">
              {property.buildingName}
              {property.unitName ? ` ${property.unitName}` : ''}
            </h2>
            <p className="pm-address">{displayAddress}</p>
          </div>
          <button type="button" className="pm-close-btn" onClick={onClose} aria-label="닫기">
            ×
          </button>
        </header>

        {/* 2. Scrollable Body */}
        <div className="pm-body">
          {/* Clean Key-Value List (Single White Surface) */}
          <dl className="pm-kv-list">
            <div className="pm-kv-row">
              <dt>권리 요약</dt>
              <dd>
                <span className={`pm-rights-badge pm-rights-${rights.tone}`}>
                  {rights.text}
                </span>
              </dd>
            </div>

            <div className="pm-kv-row">
              <dt>부동산 고유번호</dt>
              <dd className="pm-uid-cell">
                <span className="tabular">{property.registryUniqueNo || '미확인'}</span>
                {property.registryUniqueNo && (
                  <button
                    type="button"
                    className={`pm-copy-btn ${copied ? 'is-copied' : ''}`}
                    onClick={handleCopyUniqueNo}
                    aria-label="고유번호 복사"
                  >
                    {copied ? (
                      <>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        <span>복사됨</span>
                      </>
                    ) : (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    )}
                  </button>
                )}
              </dd>
            </div>

            <div className="pm-kv-row">
              <dt>최신 발급일시</dt>
              <dd className="tabular">
                {latestDoc ? formatKstDateTime(latestDoc.issuedAt) : '등록된 등본 없음'}
              </dd>
            </div>

            <div className="pm-kv-row">
              <dt>표제부 요약</dt>
              <dd>{titleSummary || 'PDF 원문에서 확인'}</dd>
            </div>
          </dl>

          {/* Lightweight Shared History */}
          {sortedDocs.length > 0 && (
            <section className={`pm-history ${sortedDocs.length === 1 ? 'is-single' : ''}`}>
              <div className="pm-history-head">
                <h3>등기 자료 이력 ({sortedDocs.length}건)</h3>
                <span>발급일시 최신순</span>
              </div>
              <ul className="pm-history-list">
                {sortedDocs.map((doc, idx) => {
                  const busy = openingDocId === doc.id;
                  return (
                    <li key={doc.id} className="pm-history-row">
                      <div className="pm-history-left">
                        <span className={idx === 0 ? 'pm-ver-badge is-latest' : 'pm-ver-badge'}>
                          {idx === 0 ? '최신' : `이전 #${sortedDocs.length - idx}`}
                        </span>
                        <span className="pm-history-date tabular">
                          {formatKstDateTime(doc.issuedAt)} 발급
                        </span>
                      </div>
                      {getDirectPdfHref(doc) ? (
                        <a
                          href={getDirectPdfHref(doc)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="pm-history-link"
                          onClick={() => onOpenPdfNewWindow(property, doc)}
                        >
                          {busy ? '여는 중...' : 'PDF 보기 ↗'}
                        </a>
                      ) : canOpenSummary(doc) ? (
                        <button type="button" className="pm-history-link" disabled={Boolean(openingSummary)}
                          onClick={() => void openSharedSummary(doc)}>
                          {openingSummary === doc.id ? '여는 중...' : '요약 열람'}
                        </button>
                      ) : <span className="pm-history-link">원본 없음</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {summaryError?.propertyId === property.id && <p role="alert">{summaryError.message}</p>}
          {summary?.propertyId === property.id && (
            <section className="pm-history" aria-live="polite" aria-label="열람한 등기 요약">
              <div className="pm-history-head">
                <h3>열람한 등기 요약</h3>
                <span>{summary.data.issuedAt ? formatKstDateTime(summary.data.issuedAt) : '발급일 미확인'}</span>
              </div>
              <dl className="pm-kv-list">
                <div className="pm-kv-row"><dt>소유권 원인</dt><dd>{summary.data.ownershipCause || '요약에 표시되지 않음'}</dd></div>
                <div className="pm-kv-row"><dt>근저당</dt><dd>{summary.data.rankLabel || '요약에 표시되지 않음'}</dd></div>
                <div className="pm-kv-row"><dt>채권최고액</dt><dd>{summary.data.mortgageAmount == null ? '요약에 표시되지 않음' : summary.data.mortgageAmount.toLocaleString('ko-KR') + '원'}</dd></div>
              </dl>
              <p>{summary.data.pointsCharged ? summary.data.pointsCharged + 'P 차감 · ' : ''}오늘 무료 열람 {Math.min(summary.data.dailyViewsUsed, summary.data.dailyFreeViews)}/{summary.data.dailyFreeViews}건</p>
            </section>
          )}

          {isWatched && (
            <section className="pm-history" aria-label="등기신청 확인 상태">
              <div className="pm-history-head"><h3>{monitorTitle}</h3></div>
              <p>{lastVerified ? <>마지막 정상 확인: {formatKstDateTime(lastVerified)}</> :
                '이 물건의 정상 조회 결과가 아직 저장되지 않았어요.'}</p>
              {watchItem?.status === 'failed' && <p>마지막 정상 결과는 유지됐지만, 그 이후 상태는 확인되지 않았어요.</p>}
              {paused && <p>관심 목록은 남아 있어요. 내 관리 물건에서 앱 알림을 다시 연장할 수 있어요.</p>}
              <p>신청 접수나 알림 없음만으로 현재 권리관계가 안전하다고 판단할 수 없어요.</p>
            </section>
          )}

          {/* Legal Notice inside Body Bottom */}
          <div className="pm-legal-notice">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
            <p>
              등기 요약 열람은 하루 10건까지 무료이고, 이후 새 요약은 건당 10P예요. 공유 요약은 발급일시 기준 참고 자료이며 원본 PDF는 업로더에게만 제공돼요. 계약·대출에 사용하거나 상세 권리관계를 확인할 때는 인터넷등기소에서 최신 증명서를 발급해 확인하세요.
            </p>
          </div>
        </div>

        {/* 3. Fixed Sticky Footer */}
        <footer className="pm-footer">
          <button
            type="button"
            className={`pm-watch-cta ${isWatched ? 'is-active' : ''}`}
            disabled={watchBusy}
            onClick={() => onToggleWatch(property)}
          >
            {watchBusy ? (
              <>
                <span className="btn-spinner btn-spinner-dark" aria-hidden="true" />
                <span>처리 중</span>
              </>
            ) : isWatched ? (
              '관심 등록 해제'
            ) : (
              <>
                <span>변동 알림 켜기</span>
                <span className="pm-free-hint">{POINTS_CONFIG.freeWatchlistCount}건 무료</span>
              </>
            )}
          </button>

          {latestDoc && latestPdfHref ? (
            <a
              href={latestPdfHref}
              target="_blank"
              rel="noopener noreferrer"
              className="pm-pdf-cta"
              onClick={() => onOpenPdfNewWindow(property, latestDoc)}
            >
              <span>등기부등본 PDF 보기</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            </a>
          ) : latestDoc && canOpenSummary(latestDoc) ? (
            <button type="button" className="pm-pdf-cta" disabled={Boolean(openingSummary)}
              onClick={() => void openSharedSummary(latestDoc)}>
              {openingSummary === latestDoc.id ? '여는 중...' : '등기 요약 열람'}
            </button>
          ) : (
            <button type="button" className="pm-pdf-cta" disabled>열람할 등기 자료 없음</button>
          )}
        </footer>
      </div>
    </div>
  );
}
