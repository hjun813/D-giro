'use client';

import { useMemo, useState } from 'react';
import {
  formatKstDateTime,
  isTestSamplePropertyId,
  type RegistryDocumentItem,
  type RegistryProperty,
  type WatchItem,
} from '@/lib/demo-catalog';
import { POINTS_CONFIG } from '@/lib/points-config';

interface SearchTabProps {
  properties: RegistryProperty[];
  documents: RegistryDocumentItem[];
  watchlist: WatchItem[];
  initialLoading: boolean;
  testActionBusy: boolean;
  onOpenDetail: (property: RegistryProperty) => void;
  onToggleWatch: (property: RegistryProperty) => void;
  onGoShare: () => void;
  onUploadTestSamples: () => void;
  onDeleteTestSamples: () => void;
}

const QUICK_SEARCH_TERMS = ['강남', '반포', '여의도', '잠실', '성수', '목동'];

export default function SearchTab({
  properties,
  documents,
  watchlist,
  initialLoading,
  testActionBusy,
  onOpenDetail,
  onToggleWatch,
  onGoShare,
  onUploadTestSamples,
  onDeleteTestSamples,
}: SearchTabProps) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | '집합건물' | '건물' | '토지'>('all');

  const watchedSet = useMemo(() => new Set(watchlist.map((w) => w.targetId)), [watchlist]);
  const hasTestSamples = useMemo(
    () => properties.some((p) => isTestSamplePropertyId(p.id)),
    [properties],
  );

  const docsByProperty = useMemo(() => {
    const map = new Map<string, RegistryDocumentItem[]>();
    for (const doc of documents) {
      const list = map.get(doc.propertyId) || [];
      list.push(doc);
      map.set(doc.propertyId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || ''));
    }
    return map;
  }, [documents]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return properties
      .filter((prop) => {
        if (typeFilter !== 'all' && prop.propertyType !== typeFilter) return false;
        if (!q) return true;
        const haystack = [
          prop.address,
          prop.buildingName,
          prop.unitName,
          prop.registryUniqueNo,
          prop.propertyType,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      })
      .map((prop) => ({
        property: prop,
        latestDoc: docsByProperty.get(prop.id)?.[0] || null,
        docCount: docsByProperty.get(prop.id)?.length || 0,
      }))
      .sort((a, b) => {
        const aTime = a.latestDoc?.issuedAt || '';
        const bTime = b.latestDoc?.issuedAt || '';
        return bTime.localeCompare(aTime);
      });
  }, [properties, docsByProperty, query, typeFilter]);

  return (
    <div className="page-container">
      <section className="hero-search hero-search-featured">
        <div className="hero-copy">
          <span className="hero-eyebrow">등기부등본 공유 · 변동 알림</span>
          <h1>등기부등본, 주소나 고유번호로 바로 찾으세요</h1>
          <p>
            이미 공유된 등기 PDF를 확인해 열람 수수료를 아끼고, 관심 물건에 변동이 생기면 즉시 알림을 받으세요.
          </p>
        </div>

        <form className="search-box-wrap" onSubmit={(e) => e.preventDefault()}>
          <div className="search-box search-box-hero">
            <svg className="search-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="주소, 건물명, 동·호수 또는 부동산 고유번호 입력 (예: 반포, 1146-2024-001001)"
              aria-label="등기 검색"
            />
            {query && (
              <button type="button" className="search-clear-btn" onClick={() => setQuery('')} aria-label="검색어 지우기">
                ×
              </button>
            )}
            <button type="submit" className="search-submit-btn">
              검색
            </button>
          </div>

          <div className="hero-sub-row">
            <div className="quick-chips">
              <span className="quick-chips-label-dark">빠른 검색</span>
              {QUICK_SEARCH_TERMS.map((word) => (
                <button
                  key={word}
                  type="button"
                  className={`chip-dark ${query === word ? 'is-active' : ''}`}
                  onClick={() => setQuery(query === word ? '' : word)}
                >
                  {word}
                </button>
              ))}
            </div>
            <span className="hero-stat-pill">현재 공유 등기 {properties.length}건</span>
          </div>
        </form>
      </section>

      <section className="test-bar" aria-label="테스트용 예시 PDF 도구">
        <div className="test-bar-info">
          <span className="badge badge-neutral">실제 등록 테스트</span>
          <span>대법원 양식 예시 PDF 10건을 실제 파싱·등록 기능으로 올리거나 일괄 삭제할 수 있습니다.</span>
        </div>
        <div className="test-bar-actions">
          <button
            type="button"
            className="btn btn-soft btn-sm"
            disabled={testActionBusy}
            onClick={onUploadTestSamples}
          >
            {testActionBusy ? (
              <>
                <span className="btn-spinner btn-spinner-dark" aria-hidden="true" />
                <span>처리 중...</span>
              </>
            ) : '예시 PDF 10건 올리기'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={testActionBusy || !hasTestSamples}
            onClick={onDeleteTestSamples}
          >
            {testActionBusy ? (
              <>
                <span className="btn-spinner btn-spinner-dark" aria-hidden="true" />
                <span>삭제 중...</span>
              </>
            ) : '예시 PDF 삭제하기'}
          </button>
        </div>
      </section>

      <section className="list-section">
        <div className="section-toolbar">
          <div className="filter-pills" role="tablist" aria-label="부동산 유형 필터">
            {(['all', '집합건물', '건물', '토지'] as const).map((type) => (
              <button
                key={type}
                type="button"
                role="tab"
                aria-selected={typeFilter === type}
                className={`pill ${typeFilter === type ? 'is-active' : ''}`}
                onClick={() => setTypeFilter(type)}
              >
                {type === 'all' ? '전체' : type}
              </button>
            ))}
          </div>
          <div className="toolbar-right">
            <span className="result-count">검색 결과 <strong>{filtered.length}</strong>건</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={onGoShare}>
              + 등기 PDF 공유 (+{POINTS_CONFIG.uploadReward}{POINTS_CONFIG.unit})
            </button>
          </div>
        </div>

        {initialLoading ? (
          <div className="loading-card" role="status" aria-live="polite">
            <div className="spinner" aria-hidden="true" />
            <p>공유된 등기부등본 목록을 불러오는 중입니다...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-card">
            <h3>{properties.length === 0 ? '아직 등록된 등기부등본이 없어요' : '검색 결과가 없어요'}</h3>
            <p>
              {properties.length === 0
                ? '실제 등기부등본 PDF를 공유하거나, 위 [예시 PDF 10건 올리기] 버튼으로 바로 테스트해 보세요.'
                : '다른 주소·건물명·고유번호로 검색하거나 새 등기 PDF를 공유해 보세요.'}
            </p>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={onGoShare}>
                등기 PDF 공유하기
              </button>
              {properties.length === 0 && (
                <button type="button" className="btn btn-secondary" disabled={testActionBusy} onClick={onUploadTestSamples}>
                  예시 PDF 10건 올리기
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="property-grid">
            {filtered.map(({ property, latestDoc, docCount }) => {
              const watched = watchedSet.has(property.id);
              const isTestSample = isTestSamplePropertyId(property.id);
              return (
                <article
                  key={property.id}
                  className="property-card property-card-clickable"
                  onClick={() => onOpenDetail(property)}
                >
                  <div className="property-card-top">
                    <div className="card-badges">
                      <span className="badge badge-info">{property.propertyType}</span>
                      {isTestSample ? (
                        <span className="badge badge-neutral">예시 PDF</span>
                      ) : (
                        <span className="badge badge-success">공유 PDF</span>
                      )}
                      {latestDoc?.riskFlags && latestDoc.riskFlags.length > 0 && (
                        <span className="badge badge-danger">{latestDoc.riskFlags.join(', ')}</span>
                      )}
                    </div>
                    <span className="unique-no">{property.registryUniqueNo}</span>
                  </div>

                  <h3 className="property-title">
                    {property.buildingName}
                    {property.unitName ? ` ${property.unitName}` : ''}
                  </h3>
                  <p className="property-address">{property.address}</p>

                  <div className="property-clean-meta">
                    <div>
                      <span className="meta-label">최신 발급일시</span>
                      <strong className="meta-value">
                        {latestDoc ? formatKstDateTime(latestDoc.issuedAt) : '등록 전'}
                      </strong>
                    </div>
                    <div>
                      <span className="meta-label">공유 등본</span>
                      <strong className="meta-value">{docCount}건 · PDF 원문</strong>
                    </div>
                  </div>

                  <div className="property-card-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onOpenDetail(property)}
                    >
                      상세 보기
                    </button>
                    <button
                      type="button"
                      className={watched ? 'btn btn-secondary is-active' : 'btn btn-secondary'}
                      onClick={() => onToggleWatch(property)}
                    >
                      {watched ? '알림 구독 중' : '변동 알림 켜기'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
