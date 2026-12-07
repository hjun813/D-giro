'use client';

import { useEffect, useState } from 'react';
import {
  formatKstDateTime,
  type RegistryDocumentItem,
  type RegistryProperty,
} from '@/lib/demo-catalog';
import { POINTS_CONFIG } from '@/lib/points-config';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';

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

function cleanDisplayAddress(address: string, buildingName: string): string {
  if (!address) return '상세 주소는 PDF 원문에서 확인하세요';
  const baseName = buildingName.split(' ')[0]?.trim();
  if (baseName && baseName.length >= 2 && address.includes(baseName)) {
    return address.replace(baseName, '').replace(/\s+/g, ' ').trim();
  }
  return address;
}

function summarizeRights(doc: RegistryDocumentItem | null): { text: string; tone: 'danger' | 'neutral' | 'clean' } {
  if (!doc) return { text: '공유된 등본 없음', tone: 'neutral' };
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
    return { text: `${mortgageLabel} · 압류 없음`, tone: 'neutral' };
  }
  return { text: '근저당 없음 · 갑구/을구 포함', tone: 'clean' };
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

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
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
              {isWatched && <span className="pm-watch-pill">변동 알림 중</span>}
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
                <h3>공유된 등본 이력 ({sortedDocs.length}건)</h3>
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
                      ) : (
                        <button
                          type="button"
                          className="pm-history-link"
                          disabled
                        >
                          PDF 없음
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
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
              갑구·을구의 상세 권리관계는 PDF 원문에서 직접 확인하세요. 공유 등본은 발급일시 기준 참고 자료이며, 계약·대출 실행 등 법적 효력이 필요한 경우 인터넷등기소에서 최신 증명서를 발급해 확인하세요.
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
              '변동 알림 중'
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
          ) : (
            <button
              type="button"
              className="pm-pdf-cta"
              disabled
            >
              <span>등기부등본 PDF 없음</span>
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
