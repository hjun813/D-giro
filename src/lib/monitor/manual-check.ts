import { applicationKey, diffApplications } from './engine.ts';
import { parseApplicationResultText } from './iros-parser.ts';
import { parseIrosPage } from './providers/iros-response.ts';
import { normalizePropertyUid } from './scheduler.ts';
import type { MonitorCheckResult, RegistryApplicationItem } from './types.ts';

export const MANUAL_RESULT_TEXT_LIMIT = 40_000;

export type ApplicationSnapshot = Record<string, Pick<RegistryApplicationItem, 'receiptDate' | 'receiptNo' | 'status'>>;

export function parseManualCheckTime(value: unknown, now = new Date()): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const time = new Date(`${value}:00+09:00`);
  if (!Number.isFinite(time.getTime()) || time > now) return null;
  const koreanTime = new Date(time.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16);
  return value === koreanTime ? time.toISOString() : null;
}

export function parseManualRegistryResult(propertyUid: string, rawText: string, checkedAt: string): MonitorCheckResult | null {
  const labelledUids = rawText.matchAll(/(?:부동산\s*)?고유\s*번호[ \t]*[:：]?[ \t]*([0-9]{14}|[0-9]{4}[- ][0-9]{4}[- ][0-9]{6})(?![0-9])/g);
  for (const [, uid] of labelledUids) {
    if (normalizePropertyUid(uid) !== propertyUid) return null;
  }

  const source = { propertyUid, checkedAt, provider: 'iros-manual' };
  // Never interpret a message embedded in an error or a partial JSON page as screen text.
  if (/^\s*(?:\[|\{)/.test(rawText) || /"(?:applCsprCsList|paginationInfo|msg_cd)"\s*:/.test(rawText)) {
    let payload: unknown;
    try { payload = JSON.parse(rawText); } catch { payload = null; }
    const parsed = parseIrosPage(payload, 1);
    if (parsed.kind === 'empty') return { ...source, status: 'ok', complete: true, applications: [] };
    return {
      ...source, status: 'failed', complete: false, applications: [],
      errorCode: parsed.kind === 'failure' ? parsed.reason : 'schema_changed',
      errorMessage: '확인된 0건 JSON만 등록할 수 있습니다. 사건이 있으면 전체 결과 표를 확인해 주세요.',
    };
  }
  // A validated property header is context, not an application row. Strip
  // only a standalone header: unknown or partially copied table rows still fail.
  const screenText = rawText.split(/\r?\n/).filter(line =>
    !/^[ \t]*(?:부동산[ \t]*)?고유[ \t]*번호[ \t]*[:：]?[ \t]*(?:[0-9]{14}|[0-9]{4}[- ][0-9]{4}[- ][0-9]{6})[ \t]*$/.test(line),
  ).join('\n');
  const result = parseApplicationResultText({ ...source, rawText: screenText });
  const keys = new Set(result.applications.map(applicationKey));
  if (keys.size !== result.applications.length) {
    return { ...source, status: 'failed', applications: [], errorCode: 'AMBIGUOUS_RECEIPT',
      errorMessage: '접수일과 번호가 같은 행이 여러 개입니다. 사건을 구분할 수 없습니다.' };
  }
  return result;
}

export function projectManualRegistryResult(
  result: NonNullable<ReturnType<typeof parseManualRegistryResult>>,
  previous: ApplicationSnapshot,
  lastSuccessAt: string | null,
) {
  const knownApplications = { ...previous };
  if (result.status !== 'ok') return { baseline: false, knownApplications, events: [] };

  const current = new Map<string, RegistryApplicationItem>();
  for (const application of result.applications) {
    const { receiptDate, receiptNo, status } = application;
    const key = applicationKey(application);
    const previousStatus = knownApplications[key]?.status;
    if (previousStatus === 'completed' || (previousStatus === 'dismissed' && status !== 'completed')) continue;
    knownApplications[key] = { receiptDate, receiptNo, status };
    current.set(key, application);
  }

  const baseline = !lastSuccessAt;
  const events = baseline ? [] : diffApplications(
    previous,
    [...current.values()],
    result.propertyUid,
    result.provider,
    result.checkedAt,
  ).filter(({ kind, application }) => kind === 'completed' ||
    (kind === 'received' && ['received', 'in_progress', 'correction'].includes(application.status)));

  return { baseline, knownApplications, events };
}
