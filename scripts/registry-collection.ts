import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { MockMonitorProvider, type MockScenarioResponse } from '../src/lib/monitor/providers/mock-provider.ts';
import { runCollectionTick, type RegistryRpc } from '../src/lib/monitor/collection-worker.ts';
import { collectionSlots } from '../src/lib/monitor/scheduler.ts';

function numberSetting(value: string | undefined, fallback: number, min: number, max: number) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error('Invalid numeric configuration');
  return number;
}

async function main() {
  const [command = 'tick', fixture] = process.argv.slice(2);
  if (!['tick', 'metrics', 'resume'].includes(command)) throw new Error('Invalid command');
  const rawUrl = process.env.REGISTRY_COLLECTION_SUPABASE_URL;
  const key = process.env.REGISTRY_COLLECTION_SERVICE_ROLE_KEY;
  if (!rawUrl || !key) throw new Error('Missing local database configuration');
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Mock collection requires a local Supabase instance');
  }
  const client = createClient(url.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(20_000) }) },
  });
  const rpc: RegistryRpc = async <T>(name: string, args?: Record<string, unknown>): Promise<T> => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw new Error(`Database operation failed (${name})`);
    return data as T;
  };

  if (command === 'resume') {
    await rpc('registry_collection_resume');
    console.log(JSON.stringify({ provider: 'mock', resumed: true }));
    return;
  }
  if (command === 'metrics') {
    const data = await rpc('registry_collection_metrics', { p_since: new Date(Date.now() - 86_400_000).toISOString() });
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  const scenarios: Record<string, MockScenarioResponse[]> = fixture ? JSON.parse(await readFile(fixture, 'utf8')) : {};
  const result = await runCollectionTick(rpc, new MockMonitorProvider(scenarios), {
    slots: collectionSlots(process.env.REGISTRY_COLLECTION_SLOTS_KST),
    spreadSeconds: numberSetting(process.env.REGISTRY_COLLECTION_SPREAD_SECONDS, 300, 0, 1800),
    limit: numberSetting(process.env.REGISTRY_COLLECTION_BATCH_SIZE, 50, 1, 500),
    timeoutMs: numberSetting(process.env.REGISTRY_COLLECTION_TIMEOUT_MS, 5000, 10, 30_000),
    holidays: new Set((process.env.REGISTRY_COLLECTION_HOLIDAYS ?? '').split(',').map(value => value.trim())),
  });
  console.log(JSON.stringify(result));
}

main().catch(() => {
  // Avoid printing environment values, URLs, response bodies or raw database errors.
  console.error('Mock 등기 수집 명령이 실패했습니다. 로컬 DB 설정, 명령 인자, 마이그레이션을 확인해 주세요.');
  process.exitCode = 1;
});
