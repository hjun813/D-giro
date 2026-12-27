import { readFile } from 'node:fs/promises';
import type { IrosCaseContract, IrosTransport } from '../../../src/lib/monitor/providers/iros-provider.ts';
import type { RegistryApplicationItem } from '../../../src/lib/monitor/types.ts';

type FixtureEnvelope = {
  result: string;
  msg_cd?: string;
  applCsprCsList: Array<{ syntheticCase: RegistryApplicationItem }>;
  paginationInfo: { currentPageNo: number; recordCountPerPage: number; totalRecordCount: number; totalPageCount: number };
};

export async function readIrosFixtures() {
  const empty: FixtureEnvelope = JSON.parse(await readFile(new URL('./empty-confirmed.json', import.meta.url), 'utf8'));
  const pages: FixtureEnvelope[] = JSON.parse(await readFile(new URL('./synthetic-pages.json', import.meta.url), 'utf8'));
  return { empty, pages };
}

export const syntheticCaseContract: IrosCaseContract = {
  acceptsSuccess: ({ result }) => result === 'FIXTURE_ONLY_SUCCESS',
  mapCase: row => (row as FixtureEnvelope['applCsprCsList'][number])?.syntheticCase ?? null,
};

type Reply = Awaited<ReturnType<IrosTransport['queryPage']>>;

export function fixtureTransport(replies: Reply[], session: Awaited<ReturnType<IrosTransport['inspectSession']>> = 'authenticated') {
  const requestedPages: number[] = [];
  const transport: IrosTransport = {
    inspectSession: async () => session,
    queryPage: async ({ page }) => {
      requestedPages.push(page);
      return replies[page - 1] ?? { kind: 'failure', reason: 'partial_response' };
    },
  };
  return { transport, requestedPages };
}

export function json(body: unknown): Reply {
  return { kind: 'json', body };
}
