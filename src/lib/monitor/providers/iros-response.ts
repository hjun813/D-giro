const noCasesCode = 'pr10.message.info.biz.sprt.0204';
const maxPages = 100;
const maxRecords = 5000;

export type IrosEnvelopeStatus = { result: string; messageCode: string | undefined };

interface PageInfo {
  page: number;
  pageSize: number;
  records: number;
  pages: number;
}

type ParsedPage =
  | { kind: 'empty' }
  | { kind: 'page'; rows: unknown[]; pagination: PageInfo }
  | { kind: 'failure'; reason: 'server_error' | 'schema_changed' | 'partial_response' };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function integer(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function parsePagination(value: unknown, expectedPage: number): PageInfo | null {
  if (!isObject(value)) return null;
  const { currentPageNo: page, recordCountPerPage: pageSize, totalRecordCount: records, totalPageCount: pages } = value;
  if (!integer(page, 1) || !integer(pageSize, 1) || !integer(records, 0) || !integer(pages, 1) ||
      page !== expectedPage || page > pages || pages > maxPages || records > maxRecords ||
      pages !== Math.max(1, Math.ceil(records / pageSize))) {
    return null;
  }
  return { page, pageSize, records, pages };
}

export function parseIrosPage(
  payload: unknown,
  expectedPage: number,
  acceptsSuccess?: (status: IrosEnvelopeStatus) => boolean,
): ParsedPage {
  if (!isObject(payload)) return { kind: 'failure', reason: 'schema_changed' };
  const { result, msg_cd: messageCode, applCsprCsList: rows, paginationInfo } = payload;
  if (typeof result !== 'string' || (messageCode !== undefined && typeof messageCode !== 'string')) {
    return { kind: 'failure', reason: 'schema_changed' };
  }

  const confirmedEmpty = result === 'FAIL' && messageCode === noCasesCode;
  if (result === 'FAIL' && !confirmedEmpty) return { kind: 'failure', reason: 'server_error' };
  if (!Array.isArray(rows)) return { kind: 'failure', reason: 'schema_changed' };

  const pagination = parsePagination(paginationInfo, expectedPage);
  if (!pagination) return { kind: 'failure', reason: 'partial_response' };
  const expectedRows = Math.min(pagination.pageSize, pagination.records - (pagination.page - 1) * pagination.pageSize);
  if (rows.length !== expectedRows) return { kind: 'failure', reason: 'partial_response' };

  if (confirmedEmpty) {
    return pagination.records === 0 ? { kind: 'empty' } : { kind: 'failure', reason: 'partial_response' };
  }
  const status = { result, messageCode: typeof messageCode === 'string' ? messageCode : undefined };
  if (pagination.records === 0 || messageCode === noCasesCode || !acceptsSuccess?.(status)) {
    return { kind: 'failure', reason: 'schema_changed' };
  }

  return { kind: 'page', rows, pagination };
}
