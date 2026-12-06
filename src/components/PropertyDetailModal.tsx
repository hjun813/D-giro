'use client';

import { useEffect, useState } from 'react';
import {
  formatKstDateTime,
  type RegistryDocumentItem,
  type RegistryProperty,
} from '@/lib/demo-catalog';
import { POINTS_CONFIG } from '@/lib/points-config';

interface PropertyDetailModalProps {
  open: boolean;
  property: RegistryProperty | null;
  documents: RegistryDocumentItem[];
  isWatched: boolean;
  openingDocId: string | null;
  watchBusy: boolean;
  onOpenPdfNewWindow: (property: RegistryProperty, doc: RegistryDocumentItem) => void;
  onToggleWatch: (property: RegistryProperty) => void;
  onClose: () => void;
}

export default function PropertyDetailModal({
  open,
  property,
  documents,
  isWatched,
  openingDocId,
  watchBusy,
  onOpenPdfNewWindow,
  onToggleWatch,
  onClose,
}: PropertyDetailModalProps) {
  const [copied, setCopied] = useState(false);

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
  const isOpeningLatest = Boolean(latestDoc && openingDocId === latestDoc.id);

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
      <div className="detail-modal detail-modal-v2" onClick={(e) => e.stopPropagation()}>
        <header className="detail-hero-header">
          <div className="detail-title-group">
            <div className="detail-badges">
              <span className="badge badge-info">{property.propertyType}</span>
              {isWatched && <span className="badge badge-success">변동 알림 구독 중</span>}
              {latestDoc?.riskFlags && latestDoc.riskFlags.length > 0 && (
                <span className="badge badge-danger">키워드 감지: {latestDoc.riskFlags.join(', ')}</span>
              )}
            </div>
            <h2 id="detail-modal-title" className="detail-title">
              {property.buildingName}
              {property.unitName ? ` ${property.unitName}` : ''}
            </h2>
            <p className="detail-address">{property.address || '상세 주소는 PDF 원문에서 확인하세요'}</p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="닫기">
            ×
          </button>
        </header>

        <div className="detail-body">
          {/* 핵심 정보 2x2 메트릭 타일 (파싱 오차 없는 정확한 정보만) */}
          <section className="detail-metrics-grid" aria-label="핵심 등기 정보">
            <div className="detail-metric-tile">
              <span className="detail-metric-label">부동산 고유번호</span>
              <div className="detail-metric-row">
                <strong className="detail-metric-val mono-num">{property.registryUniqueNo || '미확인'}</strong>
                {property.registryUniqueNo && (
                  <button type="button" className="btn-chip-copy" onClick={handleCopyUniqueNo}>
                    {copied ? '복사됨' : '복사'}
                  </button>
                )}
              </div>
            </div>

            <div className="detail-metric-tile">
              <span className="detail-metric-label">최신 등본 발급일시</span>
              <strong className="detail-metric-val">
                {latestDoc ? formatKstDateTime(latestDoc.issuedAt) : '등록된 등본 없음'}
              </strong>
            </div>

            <div className="detail-metric-tile">
              <span className="detail-metric-label">공유된 등본 버전</span>
              <strong className="detail-metric-val">{sortedDocs.length}건</strong>
            </div>

            <div className="detail-metric-tile">
              <span className="detail-metric-label">표제부 요약</span>
              <strong className="detail-metric-val">
                {[property.areaText, property.structure].filter(Boolean).join(' · ') || 'PDF 원문 참고'}
              </strong>
            </div>
          </section>

          {/* 원문 PDF 메인 액션 카드 */}
          <section className="detail-pdf-cta detail-pdf-cta-v2">
            <div className="detail-pdf-cta-top">
              <div className="pdf-icon-badge" aria-hidden="true">PDF</div>
              <div className="detail-pdf-cta-copy">
                <h3>등기부등본 원문 PDF 확인</h3>
                <p>
                  갑구(소유권) · 을구(근저당·전세권 등)의 정확한 권리관계는 새 창에서 <strong>PDF 원문</strong>을 직접 확인하세요.
                </p>
              </div>
            </div>

            <div className="detail-pdf-cta-actions">
              {latestDoc ? (
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={isOpeningLatest}
                  onClick={() => onOpenPdfNewWindow(property, latestDoc)}
                >
                  {isOpeningLatest ? (
                    <>
                      <span className="btn-spinner" aria-hidden="true" />
                      <span>PDF 여는 중...</span>
                    </>
                  ) : (
                    <>
                      <span>등기부등본 PDF 보기</span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                        <polyline points="15 3 21 3 21 9" />
                        <line x1="10" y1="14" x2="21" y2="3" />
                      </svg>
                    </>
                  )}
                </button>
              ) : (
                <div className="alert-box alert-warning">아직 등록된 등기부등본 PDF가 없습니다.</div>
              )}

              <button
                type="button"
                className={isWatched ? 'btn btn-secondary btn-lg is-active' : 'btn btn-secondary btn-lg'}
                disabled={watchBusy}
                onClick={() => onToggleWatch(property)}
              >
                {watchBusy ? (
                  <>
                    <span className="btn-spinner btn-spinner-dark" aria-hidden="true" />
                    <span>처리 중...</span>
                  </>
                ) : isWatched ? (
                  '변동 알림 구독 중'
                ) : (
                  `변동 알림 켜기 (${POINTS_CONFIG.freeWatchlistCount}건 무료)`
                )}
              </button>
            </div>
          </section>

          {/* 공유 이력 */}
          {sortedDocs.length > 0 && (
            <section className="detail-versions">
              <div className="detail-versions-head">
                <h4>공유된 등본 이력 ({sortedDocs.length}건)</h4>
                <span>발급일시 최신순</span>
              </div>
              <ul className="version-list">
                {sortedDocs.map((doc, idx) => {
                  const busy = openingDocId === doc.id;
                  return (
                    <li key={doc.id} className="version-item">
                      <div className="version-item-left">
                        <span className={idx === 0 ? 'badge badge-info' : 'badge badge-neutral'}>
                          {idx === 0 ? '최신' : `이전 #${sortedDocs.length - idx}`}
                        </span>
                        <strong className="version-date">{formatKstDateTime(doc.issuedAt)}</strong>
                      </div>
                      <button
                        type="button"
                        className="btn btn-soft btn-xs"
                        disabled={busy}
                        onClick={() => onOpenPdfNewWindow(property, doc)}
                      >
                        {busy ? (
                          <>
                            <span className="btn-spinner btn-spinner-dark" aria-hidden="true" />
                            <span>여는 중</span>
                          </>
                        ) : (
                          '새 창 보기'
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>

        <footer className="detail-modal-footer">
          <p>
            공유 등기부등본은 발급일시 기준 참고 자료입니다. 계약·대출 실행 등 법적 효력이 필요한 경우 인터넷등기소에서 최신 증명서를 발급해 확인하세요.
          </p>
        </footer>
      </div>
    </div>
  );
}
