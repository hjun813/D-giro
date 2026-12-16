'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatKstDateTime,
  REAL_SAMPLE_FILES,
  type RegistryDocumentItem,
  type RegistryProperty,
} from '@/lib/demo-catalog';
import { REGISTRY_SHARE_MODE } from '@/lib/document-sharing';
import { POINTS_CONFIG } from '@/lib/points-config';
import type { ParsedRegistryDocument } from '@/lib/registry-parser';

export interface UploadQueueItem {
  localId: string;
  file: File;
  status: 'parsing' | 'ready' | 'pii_blocked' | 'unreadable' | 'uploading' | 'published' | 'duplicate' | 'error';
  message: string;
  parsed?: ParsedRegistryDocument;
  pointsAwarded?: number;
}

interface ShareTabProps {
  isLoggedIn: boolean;
  supabaseConfigured: boolean;
  autoRunTestCounter: number;
  onRequireLogin: () => void;
  onDocumentsPublished: (items: Array<{ property: RegistryProperty; document: RegistryDocumentItem; points: number }>) => void;
  onToast: (message: string) => void;
}

export default function ShareTab({
  isLoggedIn,
  supabaseConfigured,
  autoRunTestCounter,
  onRequireLogin,
  onDocumentsPublished,
  onToast,
}: ShareTabProps) {
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [previewAllowed, setPreviewAllowed] = useState(false);
  const [shareAllowed, setShareAllowed] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoRunRef = useRef(0);

  const analyzeFiles = useCallback(
    async (files: File[], demoSamples = false): Promise<UploadQueueItem[]> => {
      if (!demoSamples && !previewAllowed) {
        onToast('파일을 보내기 전에 권한과 개인정보를 확인해 주세요.');
        return [];
      }
      if (supabaseConfigured && !isLoggedIn) {
        onRequireLogin();
        return [];
      }
      if (files.length > 200) {
        onToast('한 번에 최대 200개까지 선택할 수 있어요.');
        return [];
      }
      setShareAllowed(false);
      const pdfFiles = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
      if (pdfFiles.length === 0) {
        onToast('PDF 파일만 업로드할 수 있어요.');
        return [];
      }

      const newItems: UploadQueueItem[] = pdfFiles.map((file, idx) => ({
        localId: `${Date.now()}-${idx}-${file.name}`,
        file,
        status: 'parsing',
        message: 'PDF 텍스트 및 개인정보 검사 중...',
      }));

      setQueue((prev) => [...newItems, ...prev]);

      const analyzedResults: UploadQueueItem[] = [...newItems];
      const concurrency = 4;
      let cursor = 0;

      async function worker() {
        while (cursor < newItems.length) {
          const index = cursor++;
          const item = newItems[index];
          try {
            const form = new FormData();
            form.append('file', item.file);
            form.append('previewScope', REGISTRY_SHARE_MODE);
            const res = await fetch('/api/documents/parse', { method: 'POST', body: form });
            const data = await res.json();

            if (!res.ok) {
              const updated: UploadQueueItem = {
                ...item,
                status: 'unreadable',
                message: data?.message || '텍스트를 읽지 못했어요.',
              };
              analyzedResults[index] = updated;
              setQueue((prev) => prev.map((q) => (q.localId === item.localId ? updated : q)));
              continue;
            }

            const parsed: ParsedRegistryDocument = data.parsed;
            if (parsed.exposedRrnCount > 0) {
              const updated: UploadQueueItem = {
                ...item,
                status: 'pii_blocked',
                parsed,
                message: `주민등록번호 13자리 노출(${parsed.exposedRrnCount}건) — 미공개 발급 PDF만 공유 가능`,
              };
              analyzedResults[index] = updated;
              setQueue((prev) => prev.map((q) => (q.localId === item.localId ? updated : q)));
              continue;
            }

            if (!parsed.registryUniqueNo || !parsed.address || !parsed.issuedAt) {
              const updated: UploadQueueItem = {
                ...item,
                status: 'unreadable',
                parsed,
                message: '고유번호·주소·발급일시를 모두 확인하지 못했어요.',
              };
              analyzedResults[index] = updated;
              setQueue((prev) => prev.map((q) => (q.localId === item.localId ? updated : q)));
              continue;
            }

            const updated: UploadQueueItem = {
              ...item,
              status: 'ready',
              parsed,
              message: '기본 검사를 통과했어요. 공유 범위를 확인해 주세요.',
            };
            analyzedResults[index] = updated;
            setQueue((prev) => prev.map((q) => (q.localId === item.localId ? updated : q)));
          } catch {
            const updated: UploadQueueItem = {
              ...item,
              status: 'error',
              message: '분석 중 오류가 발생했어요.',
            };
            analyzedResults[index] = updated;
            setQueue((prev) => prev.map((q) => (q.localId === item.localId ? updated : q)));
          }
        }
      }

      await Promise.all(Array.from({ length: Math.min(concurrency, newItems.length) }, () => worker()));
      return analyzedResults;
    },
    [isLoggedIn, onRequireLogin, onToast, previewAllowed, supabaseConfigured],
  );

  const publishItems = useCallback(
    async (readyItems: UploadQueueItem[]) => {
      if (readyItems.length === 0 || !shareAllowed) return;
      setShareAllowed(false);

      if (supabaseConfigured && !isLoggedIn) {
        onRequireLogin();
        return;
      }

      setSubmitting(true);
      const publishedBatch: Array<{ property: RegistryProperty; document: RegistryDocumentItem; points: number }> = [];
      const concurrency = 5;
      let cursor = 0;

      async function uploadWorker() {
        while (cursor < readyItems.length) {
          const item = readyItems[cursor++];
          setQueue((prev) =>
            prev.map((q) => (q.localId === item.localId ? { ...q, status: 'uploading', message: '공유 등록 중...' } : q)),
          );

          const parsed = item.parsed;
          const fallbackUniqueNo = parsed?.registryUniqueNo || `DEMO-${Math.floor(100000 + Math.random() * 900000)}`;
          const propertyId = parsed?.registryUniqueNo ? `iros:${parsed.registryUniqueNo}` : '';

          if (supabaseConfigured && isLoggedIn) {
            try {
              const form = new FormData();
              form.append('file', item.file);
              form.append('shareScope', REGISTRY_SHARE_MODE);
              if (propertyId) form.append('propertyId', propertyId);
              const res = await fetch('/api/documents', { method: 'POST', body: form });
              const data = await res.json();
              const finalParsed: ParsedRegistryDocument | undefined = data.parsed || parsed;

              if (res.ok && data.status === 'published') {
                const resolvedUniqueNo = finalParsed?.registryUniqueNo || data.propertyId.replace(/^iros:/, '');
                const prop: RegistryProperty = {
                  id: data.propertyId,
                  registryUniqueNo: resolvedUniqueNo,
                  address: finalParsed?.address || '주소 미확인',
                  buildingName: finalParsed?.buildingName || item.file.name.replace(/\.pdf$/i, ''),
                  unitName: finalParsed?.unitName || '',
                  propertyType: finalParsed?.propertyType || '집합건물',
                  areaText: finalParsed?.areaText || '',
                  structure: finalParsed?.structure || '',
                };
                const doc: RegistryDocumentItem = {
                  id: data.document.id,
                  propertyId: data.propertyId,
                  issuedAt: data.document.issued_at || new Date().toISOString(),
                  createdAt: data.document.created_at || new Date().toISOString(),
                  ownerMasked: data.document.owner_masked || finalParsed?.ownerMasked || '미확인',
                  ownershipCause: data.document.ownership_cause || finalParsed?.ownershipCause || '',
                  mortgageAmount: data.document.mortgage_amount ?? finalParsed?.mortgageAmount ?? null,
                  creditor: data.document.creditor || finalParsed?.creditor || '',
                  rankLabel: data.document.rank_label || finalParsed?.rankLabel || '',
                  riskFlags: finalParsed?.riskFlags || [],
                  pdfUrl: `/api/documents/${data.document.id}/file`,
                  originalFilename: item.file.name,
                  source: 'supabase',
                  uploadedByMe: true,
                };
                const points = Number(data.pointsAwarded ?? POINTS_CONFIG.uploadReward);
                publishedBatch.push({ property: prop, document: doc, points });
                setQueue((prev) =>
                  prev.map((q) =>
                    q.localId === item.localId
                      ? { ...q, parsed: finalParsed, status: 'published', pointsAwarded: points, message: `공유 완료 (+${points}${POINTS_CONFIG.unit})` }
                      : q,
                  ),
                );
              } else if (data.status === 'duplicate') {
                setQueue((prev) =>
                  prev.map((q) =>
                    q.localId === item.localId
                      ? { ...q, parsed: finalParsed, status: 'duplicate', pointsAwarded: 0, message: '이미 공유된 동일 파일 (포인트 미지급)' }
                      : q,
                  ),
                );
              } else {
                setQueue((prev) =>
                  prev.map((q) =>
                    q.localId === item.localId
                      ? { ...q, parsed: finalParsed, status: 'error', message: data.message || '등록에 실패했어요.' }
                      : q,
                  ),
                );
              }
            } catch {
              setQueue((prev) =>
                prev.map((q) => (q.localId === item.localId ? { ...q, status: 'error', message: '네트워크 오류가 발생했어요.' } : q)),
              );
            }
          } else {
            const p = parsed!;
            const localPropertyId = `iros:${fallbackUniqueNo}`;
            const prop: RegistryProperty = {
              id: localPropertyId,
              registryUniqueNo: fallbackUniqueNo,
              address: p.address || '주소 미확인',
              buildingName: p.buildingName || item.file.name.replace(/\.pdf$/i, ''),
              unitName: p.unitName || '',
              propertyType: p.propertyType,
              areaText: p.areaText || '',
              structure: p.structure || '',
            };
            const doc: RegistryDocumentItem = {
              id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              propertyId: localPropertyId,
              issuedAt: p.issuedAt || new Date().toISOString(),
              createdAt: new Date().toISOString(),
              ownerMasked: p.ownerMasked || '소유자 미확인',
              ownershipCause: p.ownershipCause || '',
              mortgageAmount: p.mortgageAmount,
              creditor: p.creditor || '',
              rankLabel: p.rankLabel || '',
              riskFlags: p.riskFlags || [],
              pdfUrl: URL.createObjectURL(item.file),
              originalFilename: item.file.name,
              source: 'local',
              uploadedByMe: true,
            };
            const points = POINTS_CONFIG.uploadReward;
            publishedBatch.push({ property: prop, document: doc, points });
            setQueue((prev) =>
              prev.map((q) =>
                q.localId === item.localId
                  ? { ...q, status: 'published', pointsAwarded: points, message: `로컬 등록 완료 (+${points}${POINTS_CONFIG.unit})` }
                  : q,
              ),
            );
          }
        }
      }

      await Promise.all(Array.from({ length: Math.min(concurrency, readyItems.length) }, () => uploadWorker()));

      if (publishedBatch.length > 0) {
        onDocumentsPublished(publishedBatch);
      }
      setSubmitting(false);
    },
    [isLoggedIn, supabaseConfigured, onRequireLogin, onDocumentsPublished, shareAllowed],
  );

  /** 예시 파일도 분석만 하고 별도 확인 없이 공유하지 않는다. */
  const handleRunRealSampleUpload = useCallback(async () => {
    if (supabaseConfigured && !isLoggedIn) {
      onRequireLogin();
      onToast('예시 PDF 10건을 실제 등록하려면 먼저 로그인해 주세요.');
      return;
    }

    setSubmitting(true);
    try {
      const fetched = await Promise.all(
        REAL_SAMPLE_FILES.map(async (sample) => {
          const res = await fetch(sample.url);
          if (!res.ok) return null;
          const blob = await res.blob();
          return new File([blob], sample.name, { type: 'application/pdf' });
        }),
      );
      const files = fetched.filter((f): f is File => f !== null);
      if (files.length === 0) {
        onToast('예시 PDF 파일을 불러오지 못했어요.');
        setSubmitting(false);
        return;
      }

      await analyzeFiles(files, true);
      onToast('예시 파일을 분석했어요. 공유하려면 목록과 범위를 확인해 주세요.');
    } finally {
      setSubmitting(false);
    }
  }, [supabaseConfigured, isLoggedIn, onRequireLogin, onToast, analyzeFiles]);

  useEffect(() => {
    if (autoRunTestCounter > 0 && autoRunTestCounter !== lastAutoRunRef.current) {
      lastAutoRunRef.current = autoRunTestCounter;
      void handleRunRealSampleUpload();
    }
  }, [autoRunTestCounter, handleRunRealSampleUpload]);

  async function handlePublishAll() {
    const readyItems = queue.filter((q) => q.status === 'ready');
    await publishItems(readyItems);
  }

  const readyCount = queue.filter((q) => q.status === 'ready').length;
  const publishedCount = queue.filter((q) => q.status === 'published').length;
  const inProgressCount = queue.filter((q) => q.status === 'parsing' || q.status === 'uploading').length;
  const finishedCount = queue.filter((q) => q.status !== 'parsing' && q.status !== 'uploading').length;
  const progressPercent = queue.length > 0 ? Math.round((finishedCount / queue.length) * 100) : 0;
  const blockedCount = queue.filter((q) => q.status === 'pii_blocked' || q.status === 'unreadable' || q.status === 'error').length;
  const expectedPoints = readyCount * POINTS_CONFIG.uploadReward;

  return (
    <div className="page-container">
      <section className="page-head">
        <div>
          <h1>등기 요약 공유하기</h1>
          <p>
            개인·법인 모두 PDF를 최대 200건씩 선택하고, 확인한 등기 요약을 한 번에 공유할 수 있어요. 최신 등기 요약 공유 시 건당{' '}
            <strong>+{POINTS_CONFIG.uploadReward}{POINTS_CONFIG.unit}</strong>가 적립됩니다.
          </p>
        </div>
      </section>

      <section className="card-panel queue-panel" aria-label="파일 분석 전 확인">
        <p>다른 회원에게는 부동산 정보·발급일과 권리관계 요약만 보여요. PDF 원본은 업로더 계정만 열 수 있어요.</p>
        <label>
          <input type="checkbox" checked={previewAllowed} onChange={(event) => {
            setPreviewAllowed(event.target.checked);
            if (!event.target.checked) setShareAllowed(false);
          }} />
          이 파일을 제출할 권한이 있고 주민등록번호 등 불필요한 개인정보를 가렸어요. 분석을 위해 파일을 서버로 보내는 것에 동의해요.
        </label>
      </section>
      <div
        className={`dropzone ${dragOver ? 'is-dragover' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const files = Array.from(e.dataTransfer.files || []);
          if (files.length > 0) void analyzeFiles(files);
        }}
        onClick={() => previewAllowed ? inputRef.current?.click() : onToast('먼저 제출 권한을 확인해 주세요.')}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (previewAllowed) inputRef.current?.click(); else onToast('먼저 제출 권한을 확인해 주세요.'); } }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,application/pdf"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 0) void analyzeFiles(files);
            e.target.value = '';
          }}
        />
        <div className="dropzone-icon" aria-hidden="true">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
            <path d="M12 16V4" />
            <path d="m7 9 5-5 5 5" />
            <path d="M4 20h16" />
          </svg>
        </div>
        <h2>등기부등본 PDF 파일을 여기에 끌어다 놓으세요</h2>
        <p>여러 파일을 한꺼번에 선택할 수 있어요 (인터넷등기소 전자발급 PDF · 파일당 5MB 이하)</p>
        <span className="dropzone-safety">주민등록번호 노출 여부를 먼저 검사하지만, 개인정보 가림을 자동으로 보장하지는 않아요.</span>
      </div>

      {queue.length > 0 && (
        <section className="card-panel queue-panel">
          {(inProgressCount > 0 || submitting) && (
            <div className="upload-progress-wrap" role="status" aria-live="polite">
              <div className="upload-progress-head">
                <span className="upload-progress-label">
                  <span className="btn-spinner btn-spinner-dark" aria-hidden="true" />
                  <span>등기 PDF 처리 중 ({finishedCount} / {queue.length}건 완료)</span>
                </span>
                <strong>{progressPercent}%</strong>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.max(8, progressPercent)}%` }} />
              </div>
            </div>
          )}

          <label>
            <input type="checkbox" checked={shareAllowed} disabled={readyCount === 0 || inProgressCount > 0 || submitting}
              onChange={(event) => setShareAllowed(event.target.checked)} />
            아래 목록의 준비된 문서를 검토했고, 이 등기 요약을 다른 회원에게 공유할 권한이 있어요.
          </label>
          <div className="queue-header">
            <div className="queue-stats">
              <span>전체 <strong>{queue.length}</strong>건</span>
              <span className="text-primary-accent">검토 대기 <strong>{readyCount}</strong>건</span>
              {publishedCount > 0 && <span className="text-success">완료 <strong>{publishedCount}</strong>건</span>}
              {blockedCount > 0 && <span className="text-danger">제외 <strong>{blockedCount}</strong>건</span>}
            </div>
            <div className="queue-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setQueue([]); setShareAllowed(false); }} disabled={submitting}>
                목록 비우기
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!shareAllowed || readyCount === 0 || inProgressCount > 0 || submitting}
                onClick={handlePublishAll}
              >
                {submitting
                  ? '일괄 등록 중...'
                  : `${readyCount}건 일괄 공유 (+${expectedPoints.toLocaleString('ko-KR')}${POINTS_CONFIG.unit})`}
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>파일명</th>
                  <th>식별된 부동산 / 고유번호</th>
                  <th>소유자 / 근저당</th>
                  <th>발급일시</th>
                  <th>검증 상태</th>
                  <th className="align-right">적립</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((item) => (
                  <tr key={item.localId}>
                    <td className="cell-strong">
                      {item.file.name}
                      {item.status === 'ready' && !submitting && (
                        <button type="button" className="btn btn-ghost btn-sm" aria-label={item.file.name + ' 공유 목록에서 제외'}
                          onClick={() => { setQueue((current) => current.filter((row) => row.localId !== item.localId)); setShareAllowed(false); }}>
                          제외
                        </button>
                      )}
                    </td>
                    <td>
                      <div>{item.parsed?.buildingName || item.parsed?.address || '-'} {item.parsed?.unitName || ''}</div>
                      {item.parsed?.registryUniqueNo && (
                        <small className="cell-sub">{item.parsed.registryUniqueNo}</small>
                      )}
                    </td>
                    <td>
                      <div>{item.parsed?.ownerMasked || '-'}</div>
                      {item.parsed?.mortgageAmount ? (
                        <small className="cell-sub">채권최고액 {(item.parsed.mortgageAmount / 10000).toLocaleString('ko-KR')}만원</small>
                      ) : item.parsed ? (
                        <small className="cell-sub">추출된 채권최고액 없음</small>
                      ) : null}
                    </td>
                    <td>{item.parsed?.issuedAt ? formatKstDateTime(item.parsed.issuedAt) : '-'}</td>
                    <td>
                      <span
                        className={`badge ${
                          item.status === 'published'
                            ? 'badge-success'
                            : item.status === 'ready'
                              ? 'badge-info'
                              : item.status === 'duplicate'
                                ? 'badge-warning'
                                : item.status === 'parsing' || item.status === 'uploading'
                                  ? 'badge-neutral'
                                  : 'badge-danger'
                        }`}
                      >
                        {item.message}
                      </span>
                    </td>
                    <td className="align-right cell-strong">
                      {item.status === 'ready'
                        ? `+${POINTS_CONFIG.uploadReward}${POINTS_CONFIG.unit}`
                        : item.status === 'published'
                          ? `+${item.pointsAwarded ?? POINTS_CONFIG.uploadReward}${POINTS_CONFIG.unit}`
                          : '0P'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
