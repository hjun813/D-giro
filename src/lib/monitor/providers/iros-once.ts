import { watchTargetId } from '../watch-target.ts';
import { collect } from '../collection-result.ts';
import { IrosRegistryCollector, type IrosTransport } from './iros-provider.ts';
import { inspectIrosSchema } from './iros-schema.ts';

export type IrosConditions = { propertyUid: string; ownerName: string };

export function lookupConditions(value: unknown): IrosConditions | null {
  if (!value || typeof value !== 'object') return null;
  const { propertyUid, ownerName } = value as Partial<IrosConditions>;
  const target = watchTargetId(propertyUid);
  if (!target || typeof ownerName !== 'string' || !ownerName.trim() || ownerName.length > 100 ||
    /[\p{Cc}\p{Cf}*＊●]|^(?:소유자\s*)?미확인$/u.test(ownerName.trim())) return null;
  return { propertyUid: target.slice('iros:'.length), ownerName: ownerName.trim() };
}

// No retry, no storage. Reuse the exact response observed by the Collector for diagnostics.
export async function lookupIrosOnce(transport: IrosTransport, conditions: IrosConditions, timeoutMs = 60_000) {
  const input = lookupConditions(conditions);
  if (!input) return { result: 'parse_error' };
  let schema: ReturnType<typeof inspectIrosSchema> | undefined;
  const collector = new IrosRegistryCollector({
    inspectSession: signal => transport.inspectSession(signal),
    async queryPage(request) {
      const reply = await transport.queryPage(request);
      if (request.page === 1 && reply.kind === 'json') schema = inspectIrosSchema(reply.body);
      return reply;
    },
  });
  const outcome = await collect(collector, input, timeoutMs);
  if (outcome.result === 'schema_changed' && schema?.result === 'unverified_rows') {
    return { result: schema.morePages ? 'partial_response' : 'unverified_rows', schema };
  }
  if (outcome.result !== 'ok') return outcome;
  return { result: outcome.cases.length ? 'ok' : 'ok_empty', count: outcome.cases.length };
}
