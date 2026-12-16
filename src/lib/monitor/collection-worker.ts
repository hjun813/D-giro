import { collect } from './collection-result.ts';
import { collectionWindow } from './scheduler.ts';
import type { MonitorCheckRequest, RegistryMonitorProvider } from './types.ts';

type Claim = { run_id: string; property_uid: string; condition_key: string };
type Delivery = { sent: number; cancelled: number; failed: number };

export type RegistryRpc = <T>(name: string, args?: Record<string, unknown>) => Promise<T>;

export interface CollectionWorkerOptions {
  slots: string[];
  holidays?: ReadonlySet<string>;
  spreadSeconds: number;
  limit: number;
  timeoutMs: number;
}

const stopResults = new Set(['auth_required', 'session_expired', 'rate_limited', 'access_denied']);

/** Store one leased result. The existing RPC uses the Mock namespace, including during IROS fixture tests. */
export async function processCollectionClaim(
  rpc: RegistryRpc, provider: RegistryMonitorProvider, claim: Claim, timeoutMs: number,
  lookup?: Pick<MonitorCheckRequest, 'ownerName' | 'propertyType'>,
) {
  const result = await collect(provider, {
    ...lookup, propertyUid: claim.property_uid, conditionKey: claim.condition_key,
  }, timeoutMs);
  return rpc<string>('registry_collection_finish', {
    p_run: claim.run_id, p_result: result.result,
    p_observed: result.result === 'ok' ? result.observedAt : null,
    p_cases: result.result === 'ok' ? result.cases : null,
  });
}

export async function runCollectionTick(
  rpc: RegistryRpc, provider: RegistryMonitorProvider, options: CollectionWorkerOptions, now = new Date(),
) {
  if (provider.isMock !== true || provider.name !== 'mock') {
    throw new Error('현재 수집 워커는 Mock 공급자만 실행할 수 있습니다.');
  }
  const window = collectionWindow(now, options.slots, options.holidays);
  const results: Record<string, number> = {};
  if (window) {
    await rpc('registry_collection_sync');
    for (let index = 0; index < options.limit; index += 1) {
      const [claim] = await rpc<Claim[]>('registry_collection_claim', {
        p_slot: window.slotAt, p_next_slot: window.nextSlotAt, p_spread: options.spreadSeconds,
      });
      if (!claim) break;
      const saved = await processCollectionClaim(rpc, provider, claim, options.timeoutMs);
      results[saved] = (results[saved] ?? 0) + 1;
      if (stopResults.has(saved)) break;
    }
  }
  const [delivery] = await rpc<Delivery[]>('registry_collection_deliver', { p_limit: 500 });
  return { provider: 'mock', slotAt: window?.slotAt ?? null, results, delivery };
}
