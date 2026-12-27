import type { MonitorCheckRequest, MonitorCheckResult, RegistryMonitorProvider } from './types.ts';

const failures = [
  'auth_required', 'session_expired', 'rate_limited', 'access_denied', 'network_error',
  'timeout', 'server_error', 'partial_response', 'parse_error', 'schema_changed',
] as const;
type Failure = typeof failures[number];

export interface CollectedCase {
  office: string;
  receipt_date: string;
  receipt_no: string;
  purpose: string;
  status: string;
  priority: 'very_high' | 'high' | 'normal';
  ownership_transfer: boolean;
}

export type CollectionResult =
  | { result: 'ok'; observedAt: string; cases: CollectedCase[] }
  | { result: Failure };

const knownStatuses = new Set(['received', 'in_progress', 'correction', 'completed', 'dismissed', 'withdrawn']);
const labels = new Map([
  ['접수', 'received'], ['처리중', 'in_progress'], ['보정', 'correction'], ['완료', 'completed'],
  ['등기완료', 'completed'], ['각하', 'dismissed'], ['취하', 'withdrawn'],
]);

function field(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const cleaned = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return cleaned.length <= limit && !/[\p{Cc}\p{Cf}]/u.test(cleaned) ? cleaned : '';
}

function receiptDate(value: unknown): string | null {
  const source = field(value, 16);
  const packed = /^([0-9]{4})([0-9]{2})([0-9]{2})$/.exec(source);
  const separated = /^([0-9]{4})[-./]([0-9]{1,2})[-./]([0-9]{1,2})\.?$/.exec(source);
  const parts = packed ?? separated;
  if (!parts) return null;
  const iso = `${parts[1]}-${parts[2].padStart(2, '0')}-${parts[3].padStart(2, '0')}`;
  const parsed = new Date(iso);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === iso && parts[1] !== '0000' ? iso : null;
}

export function normalizeCollection(
  payload: unknown, target: MonitorCheckRequest, providerName: string,
): CollectionResult {
  if (!payload || typeof payload !== 'object') return { result: 'schema_changed' };
  const response = payload as Partial<MonitorCheckResult>;
  if (response.provider !== providerName || response.propertyUid !== target.propertyUid) {
    return { result: 'schema_changed' };
  }
  if (response.status === 'auth_required' || response.status === 'rate_limited') {
    const expired = response.status === 'auth_required' && typeof response.errorCode === 'string' &&
      response.errorCode.toLowerCase() === 'session_expired';
    return { result: expired ? 'session_expired' : response.status };
  }
  if (response.status === 'failed') {
    const code = typeof response.errorCode === 'string' ? response.errorCode.toLowerCase() as Failure : 'server_error';
    return { result: failures.includes(code) ? code : 'server_error' };
  }
  if (response.status !== 'ok' || !Array.isArray(response.applications)) return { result: 'schema_changed' };
  if (response.complete !== true) return { result: 'partial_response' };
  if (typeof response.checkedAt !== 'string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(response.checkedAt)) {
    return { result: 'parse_error' };
  }
  const observedAt = new Date(response.checkedAt);
  if (!Number.isFinite(+observedAt) || response.applications.length > 5000) return { result: 'parse_error' };
  const cases = new Map<string, CollectedCase>();
  for (const item of response.applications) {
    if (!item || typeof item !== 'object') return { result: 'schema_changed' };
    const office = field(item.registryOffice, 100);
    const date = receiptDate(item.receiptDate);
    const receiptNo = field(item.receiptNo, 40).replace(/^제\s*|\s*호$/g, '').replace(/,/g, '');
    const purpose = field(item.purpose, 120);
    const rawStatus = field(item.status, 80);
    if (!office || !date || !/^[0-9]+$/.test(receiptNo) || !purpose || !rawStatus) {
      return { result: 'parse_error' };
    }
    const status = knownStatuses.has(rawStatus) ? rawStatus : labels.get(rawStatus.replace(/\s/g, '')) ?? 'unknown';
    const label = purpose.replace(/\s/g, '');
    const ownershipTransfer = /소유권(?:일부|전부)?이전/.test(label);
    const priority = /압류|경매개시결정/.test(label) && !/말소/.test(label) ? 'very_high'
      : (/가처분|근저당권설정|신탁등기/.test(label) && !/말소/.test(label)) || ownershipTransfer ? 'high' : 'normal';
    const candidate: CollectedCase = {
      office, receipt_date: date, receipt_no: receiptNo.replace(/^0+(?=\d)/, ''),
      purpose, status, priority, ownership_transfer: ownershipTransfer,
    };
    const key = JSON.stringify([office, date, candidate.receipt_no]);
    const previous = cases.get(key);
    if (previous && (previous.purpose !== purpose || previous.status !== status)) return { result: 'partial_response' };
    cases.set(key, candidate);
  }
  return { result: 'ok', observedAt: observedAt.toISOString(), cases: [...cases.values()] };
}

export async function collect(
  provider: RegistryMonitorProvider, request: MonitorCheckRequest, timeoutMs: number,
): Promise<CollectionResult> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timedOut = new Promise<CollectionResult>(resolve => {
    timer = setTimeout(() => {
      resolve({ result: 'timeout' });
      abort.abort();
    }, timeoutMs);
  });
  try {
    const response = Promise.resolve()
      .then(() => provider.checkApplications({ ...request, signal: abort.signal }))
      .then(payload => normalizeCollection(payload, request, provider.name));
    return await Promise.race([response, timedOut]);
  } catch {
    return { result: 'server_error' };
  } finally {
    clearTimeout(timer);
  }
}
