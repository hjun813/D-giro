import { normalizeCollection, type CollectionResult } from '../collection-result.ts';
import type {
  MonitorCheckRequest, MonitorCheckResult, RegistryApplicationItem, RegistryMonitorProvider,
} from '../types.ts';
import { parseIrosPage, type IrosEnvelopeStatus } from './iros-response.ts';

export type IrosFailure = Exclude<CollectionResult, { result: 'ok' }>['result'];
export type IrosSessionStatus = 'authenticated' | 'auth_required' | 'session_expired' |
  'access_denied' | 'rate_limited' | 'schema_changed';

export type IrosPageRequest = { propertyUid: string; ownerName: string; propertyType?: string; page: number; signal?: AbortSignal };
export type IrosPageReply = { kind: 'json'; body: unknown } | { kind: 'failure'; reason: IrosFailure };

export interface IrosTransport {
  inspectSession(signal?: AbortSignal): Promise<IrosSessionStatus>;
  queryPage(input: IrosPageRequest): Promise<IrosPageReply>;
}

/** Fill in from verified non-empty responses. The default collector has no case mapping. */
export interface IrosCaseContract {
  acceptsSuccess(status: IrosEnvelopeStatus): boolean;
  mapCase(row: unknown): RegistryApplicationItem | null;
}

export class IrosRegistryCollector implements RegistryMonitorProvider {
  readonly name = 'iros';
  readonly isMock = false;
  private readonly transport: IrosTransport;
  private readonly caseContract?: IrosCaseContract;

  constructor(transport: IrosTransport, caseContract?: IrosCaseContract) {
    this.transport = transport;
    this.caseContract = caseContract;
  }

  async checkApplications(input: MonitorCheckRequest): Promise<MonitorCheckResult> {
    const { propertyUid, signal } = input;
    const ownerName = typeof input.ownerName === 'string' ? input.ownerName.trim() : '';
    // A masked display value cannot establish the owner condition for a negative result.
    if (!/^\d{4}-\d{4}-\d{6}$/.test(propertyUid) || !ownerName ||
        /[*＊●]|^(?:소유자\s*)?미확인$/.test(ownerName)) {
      return this.failure(propertyUid, 'parse_error');
    }
    if (signal?.aborted) return this.failure(propertyUid, 'timeout');

    let session: IrosSessionStatus;
    try {
      session = await this.transport.inspectSession(signal);
    } catch {
      return this.failure(propertyUid, signal?.aborted ? 'timeout' : 'network_error');
    }
    if (signal?.aborted) return this.failure(propertyUid, 'timeout');
    if (session !== 'authenticated') return this.failure(propertyUid, session);

    const rows: unknown[] = [];
    let firstPage: { pageSize: number; records: number; pages: number } | undefined;
    const acceptsSuccess = this.caseContract && ((status: IrosEnvelopeStatus) => this.caseContract.acceptsSuccess(status));
    for (let page = 1; page <= (firstPage?.pages ?? 1); page += 1) {
      let response: Awaited<ReturnType<IrosTransport['queryPage']>>;
      try {
        response = await this.transport.queryPage({ propertyUid, ownerName, propertyType: input.propertyType, page, signal });
      } catch {
        return this.failure(propertyUid, signal?.aborted ? 'timeout' : 'network_error');
      }

      if (signal?.aborted) return this.failure(propertyUid, 'timeout');
      if (response.kind === 'failure') return this.failure(propertyUid, response.reason);

      let parsed: ReturnType<typeof parseIrosPage>;
      try {
        parsed = parseIrosPage(response.body, page, acceptsSuccess);
      } catch {
        return this.failure(propertyUid, 'parse_error');
      }
      if (parsed.kind === 'failure') {
        return this.failure(propertyUid, page > 1 ? 'partial_response' : parsed.reason);
      }
      if (parsed.kind === 'empty') return this.success(propertyUid, []);

      const { pagination } = parsed;
      if (firstPage && (
        pagination.pageSize !== firstPage.pageSize || pagination.records !== firstPage.records ||
        pagination.pages !== firstPage.pages
      )) {
        return this.failure(propertyUid, 'partial_response');
      }
      firstPage ??= pagination;
      rows.push(...parsed.rows);
    }

    if (!firstPage || rows.length !== firstPage.records) return this.failure(propertyUid, 'partial_response');
    const applications: RegistryApplicationItem[] = [];
    try {
      for (const row of rows) {
        const mapped = this.caseContract?.mapCase(row);
        if (!mapped) return this.failure(propertyUid, 'parse_error');
        applications.push(mapped);
      }
    } catch {
      return this.failure(propertyUid, 'parse_error');
    }

    const result = this.success(propertyUid, applications);
    // Verify canonical case keys before returning a complete snapshot. Duplicate page records could hide unseen cases.
    const normalized = normalizeCollection(result, input, this.name);
    if (normalized.result !== 'ok') return this.failure(propertyUid, normalized.result);
    if (normalized.cases.length !== firstPage.records) return this.failure(propertyUid, 'partial_response');
    return result;
  }

  private success(propertyUid: string, applications: RegistryApplicationItem[]): MonitorCheckResult {
    return { provider: this.name, propertyUid, status: 'ok', checkedAt: new Date().toISOString(), complete: true, applications };
  }

  private failure(propertyUid: string, reason: IrosFailure): MonitorCheckResult {
    const status = reason === 'auth_required' || reason === 'session_expired' ? 'auth_required'
      : reason === 'rate_limited' ? 'rate_limited' : 'failed';
    return {
      provider: this.name, propertyUid, status, errorCode: reason, checkedAt: new Date().toISOString(),
      complete: false, applications: [],
    };
  }
}
