'use client';

import { useMemo, useState } from 'react';
import {
  type RegistryDocumentItem,
  type RegistryProperty,
  type WatchItem,
} from '@/lib/demo-catalog';
import { watchTargetId } from '@/lib/monitor/watch-target';
import { POINTS_CONFIG } from '@/lib/points-config';

interface SearchTabProps {
  properties: RegistryProperty[];
  documents: RegistryDocumentItem[];
  watchlist: WatchItem[];
  initialLoading: boolean;
  onOpenDetail: (property: RegistryProperty) => void;
  onToggleWatch: (property: RegistryProperty) => void;
  onGoShare: () => void;
  onRegisterUid: (targetId: string) => Promise<boolean>;
  onGoWatchlist: () => void;
  onQuerySubmitted?: (query: string) => void;
}

type SortOption = 'issued_desc' | 'created_desc' | 'watched_desc';

const QUICK_SEARCH_TERMS = ['강남', '반포', '여의도', '잠실', '성수', '목동'];

function formatIssuedRelative(iso: string | null | undefined): string {
  if (!iso) return '발급일 미확인';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '발급일 미확인';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const diffDays = Math.max(0, Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24)));
  const rel = diffDays === 0 ? '오늘' : `${diffDays}일 전`;
  return `${y}.${m}.${d} 발급 · ${rel}`;
}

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
  if (doc.source === 'supabase' && !doc.uploadedByMe) return { text: '요약 열람 후 권리 정보 확인', tone: 'neutral' };
  const hasRisk = doc.riskFlags && doc.riskFlags.length > 0;
  const hasMortgage = Boolean(doc.mortgageAmount && doc.mortgageAmount > 0);
  const mortgageLabel = doc.rankLabel || (hasMortgage ? '근저당 1건' : '');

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

export default function SearchTab({
  properties,
  documents,
  watchlist,
  initialLoading,
  onOpenDetail,
  onToggleWatch,
  onGoShare,
  onRegisterUid,
  onGoWatchlist,
  onQuerySubmitted,
}: SearchTabProps) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | '집합건물' | '건물' | '토지'>('all');
  const [sortBy, setSortBy] = useState<SortOption>('issued_desc');
  const [personalOpen, setPersonalOpen] = useState(false);
  const [personalUid, setPersonalUid] = useState('');
  const [personalBusy, setPersonalBusy] = useState(false);
  const [personalError, setPersonalError] = useState('');
  const [justRegistered, setJustRegistered] = useState<string | null>(null);
  const watchId = watchTargetId(personalUid);
  const propertiesById = useMemo(() => new Map(properties.map(property => [property.id, property])), [properties]);
  const registeredWatch = watchId ? watchlist.find(item =>
    watchTargetId(item.targetId) === watchId ||
    watchTargetId(propertiesById.get(item.targetId)?.registryUniqueNo) === watchId,
  ) : undefined;
  const searchWatchId = watchTargetId(query);

  function openPersonalRegistration() {
    if (searchWatchId) setPersonalUid(searchWatchId.slice(5));
    setPersonalError('');
    setPersonalOpen(true);
  }

  async function registerPersonal(event: React.FormEvent) {
    event.preventDefault();
    if (personalBusy || registeredWatch) return;
    if (!watchId) {
      setPersonalError('등기사항증명서에서 확인한 부동산 고유번호 14자리를 입력해 주세요.');
      return;
    }
    setPersonalError('');
    setPersonalBusy(true);
    try {
      if (await onRegisterUid(watchId)) setJustRegistered(watchId);
    } finally {
      setPersonalBusy(false);
    }
  }


  const watchedSet = useMemo(() => new Set(watchlist.flatMap(w => [w.targetId, watchTargetId(w.targetId)])), [watchlist]);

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
    const queryUid = watchTargetId(q);
    return properties
      .filter((prop) => {
        if (typeFilter !== 'all' && prop.propertyType !== typeFilter) return false;
        if (!q) return true;
        if (queryUid && watchTargetId(prop.registryUniqueNo) === queryUid) return true;
        const haystack = [
          prop.address,
          prop.buildingName,
          prop.unitName,
          prop.registryUniqueNo,
          prop.propertyType,
        ]
          .join(' ')
          .toLowerCase();
        return q.normalize('NFKC').split(/\s+/).every(term => haystack.normalize('NFKC').includes(term));
      })
      .map((prop) => {
        const list = docsByProperty.get(prop.id) || [];
        return {
          property: prop,
          latestDoc: list[0] || null,
          docCount: list.length,
          watched: watchedSet.has(prop.id) || (watchTargetId(prop.registryUniqueNo) !== null && watchedSet.has(watchTargetId(prop.registryUniqueNo)!)),
        };
      })
      .sort((a, b) => {
        if (sortBy === 'created_desc') {
          return (b.latestDoc?.createdAt || '').localeCompare(a.latestDoc?.createdAt || '');
        }
        if (sortBy === 'watched_desc') {
          const wDiff = Number(b.watched) - Number(a.watched);
          if (wDiff !== 0) return wDiff;
          return (b.latestDoc?.issuedAt || '').localeCompare(a.latestDoc?.issuedAt || '');
        }
        return (b.latestDoc?.issuedAt || '').localeCompare(a.latestDoc?.issuedAt || '');
      });
  }, [properties, docsByProperty, watchedSet, query, typeFilter, sortBy]);

  return (
    <div className="search-page">
      {/* Compact Light Search Hero */}
      <section className="search-hero-band">
        <div className="search-hero-inner">
          <h1 className="search-hero-title">공유된 등기 요약을 주소로 확인하세요</h1>
          <p className="search-hero-sub">
            공유 당시의 권리 정보를 확인하고, 집을 관심 등록해 확인된 등기신청 사건을 앱 알림으로 받아보세요.
          </p>

          <form className="integrated-search-form" onSubmit={e => { e.preventDefault(); if (!initialLoading && query.trim()) onQuerySubmitted?.(query.trim()); }} role="search">
            <div className="integrated-search-box">
              <svg className="integrated-search-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="도로명·지번 주소, 건물명 또는 고유번호(예: 1150-2024-001002)"
                aria-label="등기부등본 검색"
              />
              {query && (
                <button
                  type="button"
                  className="integrated-clear-btn"
                  onClick={() => setQuery('')}
                  aria-label="검색어 지우기"
                >
                  ×
                </button>
              )}
              <button type="submit" className="integrated-submit-btn" disabled={initialLoading}>
                검색
              </button>
            </div>
          </form>


          <div className="wl-header-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={openPersonalRegistration}
              aria-expanded={personalOpen} aria-controls="personal-watch-registration">
              내 집 · 임차 주택 관심 등록
            </button>
          </div>
          {personalOpen && (
            <form id="personal-watch-registration" className="card-panel bulk-box" onSubmit={registerPersonal}>
              <h2>공유된 등기가 없어도 관심 등록할 수 있어요</h2>
              <p>내 집이나 임차 주택의 등기사항증명서에 적힌 부동산 고유번호를 입력하세요. 주소만으로는 동·호수를 추정해 등록하지 않아요.</p>
              <label htmlFor="personal-watch-uid">부동산 고유번호 14자리</label>
              <input id="personal-watch-uid" type="text" inputMode="numeric" maxLength={21}
                placeholder="예: 9000-0000-000001" value={personalUid} disabled={personalBusy}
                aria-invalid={Boolean(personalError)}
                aria-describedby={personalError ? 'personal-watch-error' : undefined}
                onChange={event => {
                  setPersonalUid(event.target.value);
                  setPersonalError('');
                  setJustRegistered(null);
                }}
              />
              {personalError && <p id="personal-watch-error" role="alert">{personalError}</p>}
              {(registeredWatch || (watchId !== null && justRegistered === watchId)) ? (
                <div role="status">
                  <strong>관심 등록 완료</strong>
                  <p>{registeredWatch?.lastSuccessAt
                    ? `마지막 정상 확인: ${new Date(registeredWatch.lastSuccessAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} (한국 시간)`
                    : '아직 정상 확인 기록이 없어요. 등록만으로 변동이 없다는 뜻은 아니에요.'}</p>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onGoWatchlist}>관리 물건 확인</button>
                </div>
              ) : (
                <button type="submit" className="btn btn-primary btn-sm" disabled={personalBusy}>
                  {personalBusy ? '등록 중…' : '관심 물건으로 등록'}
                </button>
              )}
            </form>
          )}

          <div className="suggest-links" aria-label="추천 검색어">
            <span className="suggest-links-label">추천</span>
            {QUICK_SEARCH_TERMS.map((word) => (
              <button
                key={word}
                type="button"
                className={`suggest-link ${query === word ? 'is-active' : ''}`}
                onClick={() => { const next = query === word ? '' : word; setQuery(next); if (next && !initialLoading) onQuerySubmitted?.(next); }}
              >
                {word}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Results Area */}
      <div className="page-container results-container">
        <div className="filter-bar">
          <div className="segmented-filter" role="tablist" aria-label="부동산 유형 필터">
            {(['all', '집합건물', '건물', '토지'] as const).map((type) => (
              <button
                key={type}
                type="button"
                role="tab"
                aria-selected={typeFilter === type}
                className={`segmented-item ${typeFilter === type ? 'is-active' : ''}`}
                onClick={() => setTypeFilter(type)}
              >
                {type === 'all' ? '전체' : type}
              </button>
            ))}
          </div>

          <div className="filter-bar-right">
            <span className="total-count tabular">총 <strong>{filtered.length}</strong>건</span>
            <div className="sort-select-wrap">
              <select
                className="sort-select"
                value={sortBy}
                aria-label="정렬 기준"
                onChange={(e) => setSortBy(e.target.value as SortOption)}
              >
                <option value="issued_desc">최신 발급순</option>
                <option value="created_desc">최근 공유순</option>
                <option value="watched_desc">변동 알림 많은순</option>
              </select>
              <svg
                className="sort-select-chevron"
                width="15"
                height="15"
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
          </div>
        </div>

        {initialLoading ? (
          <div className="registry-grid" aria-busy="true" aria-label="등기 목록 불러오는 중">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="registry-card skeleton-card">
                <div className="skeleton-row">
                  <div className="skeleton-bar w-36" />
                  <div className="skeleton-bar w-28" />
                </div>
                <div className="skeleton-bar w-64 h-lg" />
                <div className="skeleton-bar w-52" />
                <div className="skeleton-footer">
                  <div className="skeleton-bar w-40" />
                  <div className="skeleton-bar w-20" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state-card">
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
                <path d="M14 2v4a2 2 0 0 0 2 2h4" />
                <path d="M4.268 21a2 2 0 0 0 1.727 1H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v3" />
                <path d="m9 18-1.5-1.5" />
                <circle cx="5" cy="14" r="3" />
              </svg>
            </div>
            <h3>{properties.length === 0 ? '아직 공유된 등기가 없습니다' : '조건에 맞는 등기부등본이 없습니다'}</h3>
            <p>
              {properties.length === 0
                ? '보유 중인 등기부등본 PDF를 가장 먼저 공유하고 포인트를 받아보세요.'
                : '다른 주소·건물명·고유번호로 검색하거나 직접 새 등기 PDF를 공유할 수 있습니다.'}
            </p>
            <button type="button" className="btn btn-primary empty-state-cta" onClick={onGoShare}>
              직접 첫 등기 공유하고 {POINTS_CONFIG.uploadReward}{POINTS_CONFIG.unit} 받기
            </button>
          </div>
        ) : (
          <div className="registry-grid">
            {filtered.map(({ property, latestDoc, watched }) => {
              const rights = summarizeRights(latestDoc);
              const displayAddress = cleanDisplayAddress(property.address, property.buildingName);
              return (
                <article
                  key={property.id}
                  className="registry-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenDetail(property)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenDetail(property);
                    }
                  }}
                >
                  {/* 1) Top meta */}
                  <div className="rc-top">
                    <div className="rc-meta-left">
                      <span className="rc-type">{property.propertyType}</span>
                      <span className="rc-sep" aria-hidden="true">·</span>
                      <span className="rc-uid tabular">{property.registryUniqueNo}</span>
                    </div>
                    <span className="rc-issued tabular">{formatIssuedRelative(latestDoc?.issuedAt)}</span>
                  </div>

                  {/* 2) Main info */}
                  <div className="rc-main">
                    <h3 className="rc-title">
                      {property.buildingName}
                      {property.unitName ? ` ${property.unitName}` : ''}
                    </h3>
                    <p className="rc-address">{displayAddress}</p>
                  </div>

                  {/* 3) Footer summary */}
                  <div className="rc-footer">
                    <span className={`rc-rights rc-rights-${rights.tone}`}>
                      {rights.text}
                    </span>
                    <div className="rc-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`rc-watch-btn ${watched ? 'is-active' : ''}`}
                        onClick={() => onToggleWatch(property)}
                        aria-pressed={watched}
                        title={watched ? '변동 알림 해제' : '변동 알림 켜기'}
                      >
                        {watched ? '알림 중' : '알림'}
                      </button>
                      <button
                        type="button"
                        className="rc-open-link"
                        onClick={() => onOpenDetail(property)}
                      >
                        무료 열람 →
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
