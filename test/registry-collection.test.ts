import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { parseManualRegistryResult, projectManualRegistryResult, type ApplicationSnapshot } from '../src/lib/monitor/manual-check.ts';
import { collect, normalizeCollection } from '../src/lib/monitor/collection-result.ts';
import { processCollectionClaim, runCollectionTick, type RegistryRpc } from '../src/lib/monitor/collection-worker.ts';
import { IrosRegistryCollector, type IrosCaseContract } from '../src/lib/monitor/providers/iros-provider.ts';
import { MockMonitorProvider } from '../src/lib/monitor/providers/mock-provider.ts';
import { collectionSlots, collectionWindow } from '../src/lib/monitor/scheduler.ts';
import type { RegistryApplicationItem, RegistryMonitorProvider } from '../src/lib/monitor/types.ts';
import { fixtureTransport, json, readIrosFixtures, syntheticCaseContract } from './fixtures/iros/support.ts';

const propertyUid = '9000-0000-000001';
const alice = '00000000-0000-0000-0000-000000000001';
const bob = '00000000-0000-0000-0000-000000000002';
const chris = '00000000-0000-0000-0000-000000000003';
const recordedAt = '2026-12-07T09:00:01.000Z';
const monday = new Date('2026-12-07T09:00:00Z');
const item = (receiptNo: string, overrides: Partial<RegistryApplicationItem> = {}): RegistryApplicationItem => ({
  receiptDate: '2026-12-01', registryOffice: '모의 등기소', receiptNo, purpose: '근저당권 설정',
  status: 'received', ...overrides,
});
const envelope = (applications: RegistryApplicationItem[], time = recordedAt) => ({
  provider: 'mock', propertyUid, status: 'ok', complete: true, checkedAt: time, applications,
});

test('수집 경계가 날짜·문자·사건 중복을 정규화하고 대상 불일치, 구조 변경과 부분 응답을 거부한다', () => {
  const target = { propertyUid };
  const row = item('제００１호', { receiptDate: '2026.12.1', registryOffice: ' 모의  등기소 ' });
  const normalized = normalizeCollection(envelope([row, item('1')]), target, 'mock');
  assert.equal(normalized.result, 'ok');
  if (normalized.result !== 'ok') return;
  assert.deepEqual(normalized.cases, [{
    office: '모의 등기소', receipt_date: '2026-12-01', receipt_no: '1', purpose: '근저당권 설정',
    status: 'received', priority: 'high', ownership_transfer: false,
  }]);
  assert.deepEqual(normalizeCollection(envelope([row, item('1', { status: 'completed' })]), target, 'mock'),
    { result: 'partial_response' });
  assert.deepEqual(normalizeCollection({ ...envelope([]), complete: false }, target, 'mock'), { result: 'partial_response' });
  assert.deepEqual(normalizeCollection({ ...envelope([]), complete: undefined }, target, 'mock'), { result: 'partial_response' });
  assert.deepEqual(normalizeCollection({ ...envelope([]), applications: {} }, target, 'mock'), { result: 'schema_changed' });
  assert.deepEqual(normalizeCollection({ ...envelope([]), propertyUid: 'wrong' }, target, 'mock'), { result: 'schema_changed' });
  for (const invalid of [{ receiptDate: '2026-02-30' }, { registryOffice: '' }, { receiptNo: 'ABC' }]) {
    assert.deepEqual(normalizeCollection(envelope([item('1', invalid)]), target, 'mock'), { result: 'parse_error' });
  }
  const empty = normalizeCollection(envelope([]), target, 'mock');
  assert.deepEqual(empty, { result: 'ok', observedAt: recordedAt, cases: [] });
  const unknown = normalizeCollection(envelope([item('1', { status: '새 상태' as 'unknown' })]), target, 'mock');
  assert.equal(unknown.result === 'ok' && unknown.cases[0].status, 'unknown');
  const offices = normalizeCollection(envelope([item('1'), item('1', { registryOffice: '다른 등기소' })]), target, 'mock');
  assert.equal(offices.result === 'ok' && offices.cases.length, 2);
});

test('타임아웃이 수집 중단을 알리고 공급자 오류 원문과 인증정보는 반환하지 않는다', async () => {
  let aborted = false;
  const provider: RegistryMonitorProvider = {
    name: 'mock', isMock: true,
    checkApplications: ({ signal }) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => { aborted = true; reject(new Error('test-secret')); });
    }),
  };
  assert.deepEqual(await collect(provider, { propertyUid }, 10), { result: 'timeout' });
  assert.equal(aborted, true);
  const offline = new MockMonitorProvider({ [propertyUid]: [
    { status: 'failed', errorCode: 'NETWORK_ERROR', errorMessage: 'token=secret' },
    { status: 'auth_required', errorCode: 'SESSION_EXPIRED', errorMessage: 'owner=private' },
    { status: 'failed', errorCode: 'ACCESS_DENIED' },
    { status: 'rate_limited' },
  ] });
  for (const expected of ['network_error', 'session_expired', 'access_denied', 'rate_limited']) {
    assert.deepEqual(await collect(offline, { propertyUid }, 100), { result: expected });
  }
});

test('한국시간 1~3회 슬롯을 계산하고 주말과 설정 공휴일을 건너뛴다', () => {
  const slots = collectionSlots('18:00, 09:00, 13:00');
  assert.deepEqual(collectionSlots(), ['18:30']);
  assert.throws(() => collectionSlots('09:00,09:00'));
  assert.equal(collectionWindow(new Date('2026-12-07T08:59:00+09:00'), slots), null);
  assert.equal(collectionWindow(new Date('2026-12-06T18:01:00+09:00'), slots), null);
  assert.equal(collectionWindow(monday, slots)?.slotAt, '2026-12-07T09:00:00.000Z');
  assert.equal(collectionWindow(monday, slots, new Set(['2026-12-08']))?.nextSlotAt, '2026-12-09T00:00:00.000Z');
});

async function database(context: TestContext) {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  context.after(() => db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql', import.meta.url), 'utf8'));
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const migration of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(migration, migrations), 'utf8'));
  }
  return db;
}

async function seed(db: PGlite, members = [alice]) {
  for (const member of members) {
    await db.query('insert into auth.users (id) values ($1)', [member]);
    await db.query('insert into public.watchlists (user_id, target_id) values ($1, $2)', [member, propertyUid]);
  }
  await db.exec('select public.registry_collection_sync()');
}

const rpcArgs: Record<string, string[]> = {
  registry_collection_sync: [], registry_collection_claim: ['p_slot', 'p_next_slot', 'p_spread'],
  registry_collection_finish: ['p_run', 'p_result', 'p_observed', 'p_cases'],
  registry_collection_deliver: ['p_limit'], registry_collection_metrics: ['p_since'], registry_collection_resume: [],
  registry_collection_status: ['p_after', 'p_limit'],
};
const tableRpcs = new Set(['registry_collection_claim', 'registry_collection_deliver', 'registry_collection_status']);

function databaseRpc(db: PGlite): RegistryRpc {
  return async <T>(name: string, args?: Record<string, unknown>): Promise<T> => {
    const parameters = rpcArgs[name].map(key => key === 'p_cases' ? JSON.stringify(args[key]) : args[key]);
    const placeholders = parameters.map((_param, index) => `$${index + 1}`).join(', ');
    const query = tableRpcs.has(name) ? `select * from public.${name}(${placeholders})`
      : `select public.${name}(${placeholders}) as value`;
    const { rows } = await db.query<{ value: unknown }>(query, parameters);
    return (tableRpcs.has(name) ? rows : rows[0].value) as T;
  };
}

function slotClock() {
  let cursor = Date.now() - 3_600_000;
  return () => ({
    p_slot: new Date(cursor += 1000).toISOString(),
    p_next_slot: new Date(Date.now() + 3_600_000).toISOString(), p_spread: 0,
  });
}

function rounds(db: PGlite) {
  const rpc = databaseRpc(db);
  const nextSlot = slotClock();
  const claim = (slot = nextSlot()) => rpc<{ run_id: string; property_uid: string; condition_key: string }[]>(
    'registry_collection_claim', slot);
  const finish = async (run: string, applications: RegistryApplicationItem[], override?: string) => {
    const { rows: [row] } = await db.query<{ time: string }>('select clock_timestamp()::text as time');
    const observed = override ?? new Date(row.time).toISOString();
    const outcome = normalizeCollection(envelope(applications, observed), { propertyUid }, 'mock');
    assert.equal(outcome.result, 'ok');
    return rpc<string>('registry_collection_finish', {
      p_run: run, p_result: 'ok', p_observed: observed, p_cases: outcome.result === 'ok' ? outcome.cases : null,
    });
  };
  const snapshot = async (applications: RegistryApplicationItem[]) => {
    const [job] = await claim();
    return finish(job.run_id, applications);
  };
  return { rpc, claim, finish, snapshot, nextSlot };
}

test('PostgreSQL 기준선, 신규 1건·여러 건, 상태·목적 동시 변경, 순서·반복·미관측·재관측을 검증한다', async context => {
  const db = await database(context);
  await seed(db, [alice, bob]);
  const { rpc, snapshot } = rounds(db);
  assert.equal(await snapshot([item('1')]), 'ok');
  assert.equal((await db.query('select * from public.change_events')).rows.length, 0);
  assert.equal((await db.query<{ priority: string }>('select priority from public.registry_collected_cases')).rows[0].priority, 'high');
  const [baseline] = await rpc<{ has_important_open_case: boolean }[]>('registry_collection_status', { p_after: null, p_limit: 10 });
  assert.equal(baseline.has_important_open_case, true);
  assert.equal(await snapshot([item('1'), item('2')]), 'ok');
  assert.equal((await db.query('select * from public.change_events')).rows.length, 1);
  const [withNewCase] = await rpc<{ state: string }[]>('registry_collection_status', { p_after: null, p_limit: 10 });
  assert.equal(withNewCase.state, 'new_case');
  const changed = item('1', { status: 'completed', purpose: '근저당권 말소' });
  assert.equal(await snapshot([changed, item('2'), item('3'), item('4')]), 'ok');
  assert.equal(await snapshot([item('4'), item('3'), item('2'), changed, changed]), 'ok');
  assert.deepEqual((await db.query(
    'select registry_event_type as kind from public.change_events order by registry_event_type')).rows,
  ['NEW_CASE', 'NEW_CASE', 'NEW_CASE', 'PURPOSE_CHANGED', 'STATUS_CHANGED'].map(kind => ({ kind })));
  const original = (await db.query<{ last_seen_at: Date }>("select last_seen_at from public.registry_collected_cases where receipt_no='1'")).rows[0];
  assert.equal(await snapshot([]), 'ok');
  const missed = (await db.query<{ last_seen_at: Date; not_observed_since: Date }>(
    "select last_seen_at, not_observed_since from public.registry_collected_cases where receipt_no='1'")).rows[0];
  assert.deepEqual(missed.last_seen_at, original.last_seen_at);
  assert.ok(missed.not_observed_since);
  assert.equal(await snapshot([changed]), 'ok');
  assert.equal((await db.query<{ not_observed_since: Date | null }>(
    "select not_observed_since from public.registry_collected_cases where receipt_no='1'")).rows[0].not_observed_since, null);
  assert.equal(await snapshot([item('1', { ...changed, status: 'in_progress' })]), 'ok');
  assert.equal(await snapshot([changed]), 'ok');
  assert.equal(await snapshot([{ ...changed, purpose: '근저당권 일부말소' }]), 'ok');
  assert.equal(await snapshot([{ ...changed, purpose: '근저당권 일부말소', status: 'unknown' }]), 'ok');
  assert.deepEqual((await db.query("select state_version, status from public.registry_collected_cases where receipt_no='1'")).rows[0],
    { state_version: 5, status: 'completed' });
  assert.equal((await db.query('select * from public.registry_notification_deliveries')).rows.length, 16);
});

test('부분·파싱 실패는 최초 기준을 만들지 않고 정상 빈 기준만 신규 사건 비교에 사용한다', async context => {
  const db = await database(context);
  await seed(db);
  const { rpc, claim, snapshot } = rounds(db);
  for (const result of ['partial_response', 'parse_error', 'schema_changed']) {
    const [job] = await claim();
    assert.equal(await rpc('registry_collection_finish', {
      p_run: job.run_id, p_result: result, p_observed: null, p_cases: null,
    }), result);
  }
  assert.deepEqual((await db.query('select last_success_at from public.registry_collection_targets')).rows, [{ last_success_at: null }]);
  assert.equal(await snapshot([]), 'ok');
  assert.equal(await snapshot([item('1')]), 'ok');
  assert.equal((await db.query('select * from public.change_events')).rows.length, 1);
});

test('동일 작업·경합·지연, 조건별 수집, 장애 보류·재개, 소유권 완료 보류를 검증한다', async context => {
  const db = await database(context);
  await seed(db, [alice, bob, chris]);
  await db.query("insert into public.registry_watch_conditions values ($1, $2, 'scope-joint')", [chris, propertyUid]);
  await db.exec('select public.registry_collection_sync()');
  const { rpc, claim, finish, nextSlot } = rounds(db);
  const slot = nextSlot();
  const inParallel = await Promise.all([claim(slot), claim(slot), claim(slot)]);
  const jobs = inParallel.flat();
  assert.deepEqual(jobs.map(job => job.condition_key).sort(), ['default', 'scope-joint']);
  for (const job of jobs) assert.equal(await finish(job.run_id, []), 'ok');
  assert.deepEqual(await claim(slot), []);
  assert.equal(await finish(jobs[0].run_id, [item('1')]), 'already_finished');

  const failedSlot = nextSlot();
  const failed = [...await claim(failedSlot), ...await claim(failedSlot)];
  const single = failed.find(job => job.condition_key === 'default');
  const joint = failed.find(job => job.condition_key === 'scope-joint');
  assert.equal(await finish(joint.run_id, [item('8', { purpose: '가압류' })]), 'ok');
  assert.equal(await rpc('registry_collection_finish', {
    p_run: single.run_id, p_result: 'session_expired', p_observed: null, p_cases: null,
  }), 'session_expired');
  assert.deepEqual(await claim(), []);
  await rpc('registry_collection_resume');

  const lateSlot = nextSlot();
  const expired = [...await claim(lateSlot), ...await claim(lateSlot)];
  const stale = expired.find(job => job.condition_key === 'default');
  await db.query("update public.registry_collection_targets set lease_until=now()-interval '1 second', next_attempt_at=now() where lease_id=$1", [stale.run_id]);
  const [replacement] = await claim(lateSlot);
  assert.equal(replacement.condition_key, 'default');
  assert.equal(await finish(stale.run_id, [item('10')]), 'already_finished');
  assert.equal(await finish(replacement.run_id, [item('9')], '2026-01-01T00:00:00Z'), 'stale');
  const remaining = expired.find(job => job.condition_key === 'scope-joint');
  assert.equal(await finish(remaining.run_id, []), 'ok');

  const recoverySlot = nextSlot();
  const resumed = [...await claim(recoverySlot), ...await claim(recoverySlot)];
  const transfer = item('11', { status: 'completed', purpose: '소유권 이전' });
  assert.equal(await finish(resumed.find(job => job.condition_key === 'default').run_id, [transfer]), 'ok');
  assert.equal(await finish(resumed.find(job => job.condition_key === 'scope-joint').run_id, []), 'ok');
  assert.deepEqual((await db.query("select owner_refresh_required from public.registry_collection_targets where condition_key='default'")).rows,
    [{ owner_refresh_required: true }]);
  assert.deepEqual((await db.query("select user_id from public.registry_notification_deliveries d join public.change_events e on e.id=d.event_id where e.registry_details->'current'->>'purpose'='가압류'")).rows, [{ user_id: chris }]);
  assert.deepEqual((await db.query("select count(*)::int as count from public.registry_collected_cases where receipt_no in ('9','10')")).rows, [{ count: 0 }]);
});

test('일시 장애에 1분·2분 후 최대 두 번 재시도하고 새 회차에 복구한다', async context => {
  const db = await database(context);
  await seed(db);
  const { rpc, claim, finish, nextSlot } = rounds(db);
  const slot = nextSlot();
  const [first] = await claim(slot);
  assert.equal(await finish(first.run_id, [item('1')]), 'ok');
  const outageSlot = nextSlot();
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const [job] = await claim(outageSlot);
    assert.equal(await rpc('registry_collection_finish', {
      p_run: job.run_id, p_result: 'timeout', p_observed: null, p_cases: null,
    }), 'timeout');
    assert.deepEqual(await claim(outageSlot), []);
    assert.deepEqual((await db.query(`
      select attempts_in_slot, last_result, last_success_at is not null as prior_success
      from public.registry_collection_targets
    `)).rows, [{ attempts_in_slot: attempt, last_result: 'timeout', prior_success: true }]);
    if (attempt < 3) {
      assert.deepEqual((await db.query(`
        select round(extract(epoch from t.next_attempt_at-r.finished_at))::int as seconds
        from public.registry_collection_targets t join public.registry_collection_runs r on r.id=$1
      `, [job.run_id])).rows, [{ seconds: attempt * 60 }]);
    }
    await db.exec("update public.registry_collection_targets set next_attempt_at=now()-interval '1 second'");
  }
  assert.deepEqual(await claim(outageSlot), []);
  const [restored] = await claim();
  assert.equal(await finish(restored.run_id, [item('1')]), 'ok');
  assert.deepEqual((await db.query('select failures, last_result from public.registry_collection_targets')).rows,
    [{ failures: 0, last_result: 'ok' }]);
  assert.equal((await db.query('select * from public.change_events')).rows.length, 0);
});

test('사건·이벤트·발송대기 저장이 함께 롤백되며 동일 lease로 재시도할 수 있다', async context => {
  const db = await database(context);
  await seed(db);
  const { claim, finish, snapshot } = rounds(db);
  await snapshot([item('1')]);
  const [job] = await claim();
  await db.exec(`
    create function public.fail_outbox() returns trigger language plpgsql as $$
    begin raise exception 'mock-outbox-failure'; end; $$;
    create trigger fail_outbox before insert on public.registry_notification_deliveries
      for each row execute function public.fail_outbox();
  `);
  const updated = [item('1', { status: 'completed' })];
  await assert.rejects(finish(job.run_id, updated), /mock-outbox-failure/);
  assert.deepEqual((await db.query('select status, state_version from public.registry_collected_cases')).rows,
    [{ status: 'received', state_version: 1 }]);
  assert.equal((await db.query('select * from public.change_events')).rows.length, 0);
  await db.exec('drop trigger fail_outbox on public.registry_notification_deliveries');
  assert.equal(await finish(job.run_id, updated), 'ok');
  assert.equal((await db.query('select * from public.registry_notification_deliveries')).rows.length, 1);
});

test('회원용 수동 경로에서 주소별 구독 → 검증된 0건 → 첫 처리중 → 재조회·오류 → 해제 후 완료를 검증한다', async context => {
  const db = await database(context);
  const { empty } = await readIrosFixtures();
  await db.exec(`
    insert into auth.users (id) values ('${alice}'), ('${bob}'), ('${chris}');
    insert into public.properties (id, registry_unique_no, location_name, address, property_type, building_name, unit_name)
      values ('unit101', '${propertyUid}', '예시', '테스트로 1', '집합건물', '예시', '101호'),
             ('unit102', '9000-0000-000002', '예시', '테스트로 1', '집합건물', '예시', '102호');
    insert into public.watchlists (user_id, target_id) values
      ('${alice}', 'unit101'), ('${alice}', 'iros:${propertyUid}'), ('${bob}', 'iros:${propertyUid}'), ('${chris}', 'unit102');
  `);
  const check = async (text: string, minute: number) => {
    const time = new Date(Date.parse(recordedAt) + minute * 60_000).toISOString();
    const result = parseManualRegistryResult(propertyUid, text, time);
    assert.ok(result);
    const [old] = (await db.query<{revision: number; known_applications: ApplicationSnapshot; last_success_at: Date | null}>(
      'select * from public.monitor_states where property_uid=$1', [propertyUid])).rows;
    const next = projectManualRegistryResult(result, old?.known_applications ?? {}, old?.last_success_at?.toISOString() ?? null);
    const saved = await db.query<{outcome: string; notifications_created: number}>(
      'select * from public.commit_manual_registry_check($1,$2,$3,$4,$5,$6)', [
        propertyUid, old?.revision ?? 0, time, result.status, JSON.stringify(next.knownApplications),
        JSON.stringify(next.events.map(e => ({ event_key: e.eventKey, kind: e.kind }))),
      ]);
    assert.equal(saved.rows[0].outcome, 'applied');
    return Number(saved.rows[0].notifications_created);
  };
  const row = '2026-12-07 | 42 | 소유권이전 | ';
  assert.equal(await check(JSON.stringify(empty), 0), 0);
  assert.equal(await check(row + '처리중', 1), 2);
  assert.equal(await check(row + '처리중', 2), 0);
  assert.equal(await check(JSON.stringify({ ...empty, msg_cd: 'unexpected' }), 3), 0);
  assert.deepEqual((await db.query('select last_status, last_success_at from public.monitor_states')).rows,
    [{ last_status: 'failed', last_success_at: new Date(Date.parse(recordedAt) + 120_000) }]);
  await db.query('delete from public.watchlists where user_id=$1', [bob]);
  assert.equal(await check(row + '등기완료', 4), 1);
  assert.equal(await check(row + '등기완료', 5), 0);
  await db.exec('set role authenticated');
  for (const [id, kinds] of [[alice, ['completed', 'received']], [bob, ['received']], [chris, []]] as const) {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    const inbox = await db.query('select kind, registry_mock from public.notifications order by kind');
    assert.deepEqual(inbox.rows, kinds.map(kind => ({ kind, registry_mock: false })));
  }
});

test('알림 저장·확인 장애를 롤백 후 재시도하고, 해제 회원과 일반 앱에서 Mock 알림을 제외한다', async context => {
  const db = await database(context);
  await db.exec(await readFile(new URL('./manual-monitor.sql', import.meta.url), 'utf8'));
  await seed(db, [alice, bob]);
  const { rpc, snapshot } = rounds(db);
  await snapshot([]);
  await snapshot([item('1')]);
  await db.query('delete from public.watchlists where user_id=$1', [bob]);
  await db.exec(`
    create function public.fail_delivery_ack() returns trigger language plpgsql as $$
    begin if new.status = 'sent' then raise exception 'mock-sensitive-error'; end if; return new; end; $$;
    create trigger fail_delivery_ack before update on public.registry_notification_deliveries
      for each row execute function public.fail_delivery_ack();
  `);
  assert.deepEqual(await rpc('registry_collection_deliver', { p_limit: 20 }), [{ sent: 0, cancelled: 1, failed: 1 }]);
  assert.equal((await db.query('select * from public.notifications')).rows.length, 0);
  assert.equal((await db.query('select * from public.change_events')).rows.length, 1);
  await db.exec(`
    drop trigger fail_delivery_ack on public.registry_notification_deliveries;
    update public.registry_notification_deliveries set next_attempt_at=now();
  `);
  assert.deepEqual(await rpc('registry_collection_deliver', { p_limit: 20 }), [{ sent: 1, cancelled: 0, failed: 0 }]);
  assert.deepEqual(await rpc('registry_collection_deliver', { p_limit: 20 }), [{ sent: 0, cancelled: 0, failed: 0 }]);
  assert.equal((await db.query('select * from public.notifications where registry_mock')).rows.length, 1);
  await db.query("insert into public.notifications (user_id, property_id, kind) values ($1, $2, 'received')", [alice, propertyUid]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [alice]);
  await db.exec('set role authenticated');
  assert.deepEqual((await db.query('select registry_mock from public.notifications')).rows, [{ registry_mock: false }]);
  await assert.rejects(db.query('select public.registry_collection_sync()'), /permission denied/);
  await assert.rejects(db.query('select * from public.registry_collected_cases'), /permission denied/);
  await db.exec('reset role');
  const metrics = await rpc('registry_collection_metrics', { p_since: '2025-01-01T00:00:00Z' });
  assert.deepEqual((metrics as { deliveries: unknown }).deliveries, { sent: 1, cancelled: 1 });
  assert.doesNotMatch(JSON.stringify(metrics), /mock-sensitive-error/);
});

test('로컬 Mock HTTP 서버 100대상 두 회차에서 워커와 DB 알림 경로를 실행한다', async context => {
  const db = await database(context);
  await db.query('insert into auth.users (id) values ($1)', [alice]);
  await db.query(
    "insert into public.watchlists (user_id, target_id) select $1, '9000-0000-' || lpad(i::text, 6, '0') from generate_series(1,100) i",
    [alice]);
  let applications: RegistryApplicationItem[] = [];
  let httpCalls = 0;
  const server = createServer((request, response) => {
    httpCalls += 1;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ ...envelope(applications, new Date().toISOString()), propertyUid: request.url.slice(1) }));
  });
  await new Promise<void>((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  context.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const mock: RegistryMonitorProvider = {
    name: 'mock', isMock: true,
    checkApplications: async ({ propertyUid: uid, signal }) =>
      (await fetch(`http://127.0.0.1:${address.port}/${uid}`, { signal })).json(),
  };
  const { rpc } = rounds(db);
  const clock = slotClock();
  const options = { slots: ['18:00'], spreadSeconds: 0, limit: 100, timeoutMs: 2000 };
  const started = performance.now();
  for (let index = 0; index < 2; index += 1) {
    const slot = clock();
    const rebase: RegistryRpc = (name, args) => rpc(name, name.endsWith('_claim') ? slot : args);
    const output = await runCollectionTick(rebase, mock, options, monday);
    assert.deepEqual(output.results, { ok: 100 });
    assert.deepEqual(output.delivery, { sent: index * 100, cancelled: 0, failed: 0 });
    applications = [item('1', { purpose: '가압류' })];
  }
  assert.equal(httpCalls, 200);
  context.diagnostic(`200 local HTTP collections + PostgreSQL + 100 inbox writes in ${Math.round(performance.now() - started)} ms`);
});

test('IROS Fixture가 기존 PostgreSQL 기준선, 사건 감지, 알림 대기와 실패 보존을 거친다', async context => {
  const db = await database(context);
  await seed(db);
  const { empty, pages } = await readIrosFixtures();
  const { rpc, claim } = rounds(db);
  const lookup = { ownerName: '가상 소유자' };
  const persist = async (bodies: unknown[], contract?: IrosCaseContract) => {
    const { transport } = fixtureTransport(bodies.map(json));
    const [job] = await claim();
    return processCollectionClaim(rpc, new IrosRegistryCollector(transport, contract), job, 500, lookup);
  };
  const cases = () => db.query('select receipt_no, not_observed_since from public.registry_collected_cases order by receipt_no');

  const { transport, requestedPages } = fixtureTransport([json(empty)]);
  await assert.rejects(runCollectionTick(rpc, new IrosRegistryCollector(transport),
    { slots: ['18:00'], spreadSeconds: 0, limit: 1, timeoutMs: 500 }, monday), /Mock 공급자만/);
  assert.deepEqual(requestedPages, []);
  assert.equal(await persist([empty]), 'ok');
  assert.equal((await cases()).rows.length, 0);
  assert.deepEqual((await db.query('select result, case_count from public.registry_collection_runs')).rows,
    [{ result: 'ok', case_count: 0 }]);
  assert.equal((await db.query('select * from public.change_events')).rows.length, 0);

  assert.equal(await persist(pages, syntheticCaseContract), 'ok');
  const initialCases = (await cases()).rows;
  assert.deepEqual(initialCases, [
    { receipt_no: '1', not_observed_since: null }, { receipt_no: '2', not_observed_since: null },
  ]);
  const initialSuccess = (await db.query('select last_success_at from public.registry_collection_targets')).rows;
  assert.deepEqual((await db.query('select registry_event_type from public.change_events order by id')).rows,
    [{ registry_event_type: 'NEW_CASE' }, { registry_event_type: 'NEW_CASE' }]);
  assert.deepEqual(await rpc('registry_collection_deliver', { p_limit: 5 }), [{ sent: 2, cancelled: 0, failed: 0 }]);
  assert.deepEqual(await rpc('registry_collection_deliver', { p_limit: 5 }), [{ sent: 0, cancelled: 0, failed: 0 }]);
  assert.equal((await db.query('select * from public.notifications where registry_mock')).rows.length, 2);

  assert.equal(await persist([{ ...empty, msg_cd: 'unknown-fixture-code' }]), 'server_error');
  assert.equal(await persist([pages[0]], syntheticCaseContract), 'partial_response');
  assert.deepEqual((await cases()).rows, initialCases);
  assert.deepEqual((await db.query('select last_success_at from public.registry_collection_targets')).rows, initialSuccess);

  assert.equal(await persist([empty]), 'ok');
  const missed = await db.query<{ not_observed_since: string }>(
    'select not_observed_since from public.registry_collected_cases where not_observed_since is not null');
  assert.equal(missed.rows.length, 2);
  assert.equal((await db.query('select * from public.change_events')).rows.length, 2);

  const expired = fixtureTransport([json(pages[0]), { kind: 'failure', reason: 'session_expired' }]);
  const [job] = await claim();
  assert.equal(await processCollectionClaim(rpc, new IrosRegistryCollector(expired.transport, syntheticCaseContract),
    job, 500, lookup), 'session_expired');
  assert.deepEqual((await db.query('select hold_reason from public.registry_collection_control')).rows,
    [{ hold_reason: 'session_expired' }]);
  assert.deepEqual(await claim(), []);
});
test('18:30 KST 하루 한 번 동일 조회 조건 1건을 수집하고 두 구독자에게만 알림을 한 번씩 저장한다', async context => {
  const db = await database(context);
  // Keep PostgreSQL's schedule comparisons and the worker's injected time aligned.
  // This clock is session-local to the in-memory test database, not a migration change.
  await db.exec(`
    create function public.registry_test_clock() returns timestamptz
      language sql stable set search_path = ''
      as $$ select current_setting('registry_test.time')::timestamptz $$;
  `);
  for (const signature of [
    'public.registry_collection_claim(timestamptz,timestamptz,integer)',
    'public.registry_collection_finish(uuid,text,timestamptz,jsonb)',
    'public.registry_collection_deliver(integer)',
  ]) {
    const { rows: [row] } = await db.query<{ definition: string }>(
      "select pg_get_functiondef($1::regprocedure) as definition", [signature]);
    assert.match(row.definition, /clock_timestamp\(\)/);
    await db.exec(row.definition.replaceAll('clock_timestamp()', 'public.registry_test_clock()'));
  }

  await seed(db, [alice, bob]);
  await db.query('insert into auth.users (id) values ($1)', [chris]);
  const rpc = databaseRpc(db);
  const options = { slots: collectionSlots(), spreadSeconds: 0, limit: 10, timeoutMs: 1000 };
  let applications: RegistryApplicationItem[] = [];
  let checkedAt = '';
  let complete = true;
  const calls: { propertyUid: string; conditionKey: string | undefined }[] = [];
  const provider: RegistryMonitorProvider = {
    name: 'mock', isMock: true,
    async checkApplications(request) {
      calls.push({ propertyUid: request.propertyUid, conditionKey: request.conditionKey });
      return { ...envelope(applications, checkedAt), status: 'ok', complete };
    },
  };
  async function tick(time: string) {
    const now = new Date(time);
    checkedAt = now.toISOString();
    await db.query("select set_config('registry_test.time', $1, false)", [checkedAt]);
    return runCollectionTick(rpc, provider, options, now);
  }
  const counts = async () => (await db.query(
    'select user_id, count(*)::int as count from public.notifications where registry_mock group by user_id order by user_id',
  )).rows;

  assert.equal((await tick('2030-06-03T18:29:00+09:00')).slotAt, null);
  assert.equal(calls.length, 0);
  const baseline = await tick('2030-06-03T18:30:00+09:00');
  assert.deepEqual(baseline.results, { ok: 1 });
  assert.equal(baseline.delivery.sent, 0);
  assert.deepEqual(await counts(), []);
  assert.deepEqual((await tick('2030-06-03T18:31:00+09:00')).results, {});
  assert.equal(calls.length, 1);

  applications = [item('9')];
  assert.equal((await tick('2030-06-04T18:29:00+09:00')).slotAt, null);
  const changed = await tick('2030-06-04T18:30:00+09:00');
  assert.equal(changed.slotAt, '2030-06-04T09:30:00.000Z');
  assert.deepEqual(changed.results, { ok: 1 });
  assert.deepEqual(changed.delivery, { sent: 2, cancelled: 0, failed: 0 });
  assert.deepEqual((await tick('2030-06-04T18:31:00+09:00')).results, {});
  assert.equal(calls.length, 2);

  const unchanged = await tick('2030-06-05T18:30:00+09:00');
  assert.deepEqual(unchanged.results, { ok: 1 });
  assert.equal(unchanged.delivery.sent, 0);
  complete = false;
  applications = [];
  const failed = await tick('2030-06-06T18:30:00+09:00');
  assert.deepEqual(failed.results, { partial_response: 1 });
  assert.equal(failed.delivery.sent, 0);
  const { rows: [state] } = await db.query<{ last_success_at: Date; last_result: string }>(
    'select last_success_at, last_result from public.registry_collection_targets');
  assert.equal(state.last_success_at.toISOString(), '2030-06-05T09:30:00.000Z');
  assert.equal(state.last_result, 'partial_response');
  assert.deepEqual(calls, Array.from({ length: 4 }, () => ({ propertyUid, conditionKey: 'default' })));
  assert.deepEqual(await counts(), [alice, bob].map(user_id => ({ user_id, count: 1 })));
  assert.deepEqual((await db.query(
    'select registry_event_type from public.change_events',
  )).rows, [{ registry_event_type: 'NEW_CASE' }]);
  context.diagnostic('KST four weekdays: 0 early / 1 per scheduled day / 0 same-slot repeats; 1 change / 2 inbox rows / 0 outsider alerts');
});


test('공개 문서의 필드로 만든 사건 1건은 알림을 만들고 새 상태·불완전 응답을 구분한다', async context => {
  const db = await database(context);
  await seed(db, [alice, bob]);
  const { empty } = await readIrosFixtures();
  const { rpc, claim } = rounds(db);

  // Fixture-only contract: documented row keys do not verify the IROS envelope,
  // field formats or date/office mappings. Never enable it in the live provider.
  const tag = 'DOCUMENTED_FIELDS_FIXTURE_ONLY';
  const oneCase = (code: string) => ({
    result: tag,
    applCsprCsList: [{
      recev_regt_name: '모의 등기소',
      a101recev_date: '20261201',
      a101recev_no: '00042',
      e033rgs_sel_name: '근저당권 설정',
      a101handl_stat_cd: code,
    }],
    paginationInfo: { currentPageNo: 1, recordCountPerPage: 10, totalRecordCount: 1, totalPageCount: 1 },
  });

  const statuses = new Map<string, RegistryApplicationItem['status']>([
    ['15501', 'correction'],
    ['15502', 'dismissed'],
    ['15503', 'completed'],
  ]);
  const documentedFixtureContract: IrosCaseContract = {
    acceptsSuccess: ({ result }) => result === tag,
    mapCase(input) {
      if (input === null || typeof input !== 'object' || Array.isArray(input)) return null;
      const row = input as Record<string, unknown>;
      const { recev_regt_name: office, a101recev_date: date, a101recev_no: number,
        e033rgs_sel_name: purpose, a101handl_stat_cd: code } = row;
      const status = typeof code === 'string' ? statuses.get(code) : undefined;
      if (typeof office !== 'string' || typeof number !== 'string' || typeof purpose !== 'string' ||
          typeof date !== 'string' || !/^\d{8}$/.test(date) || !status) return null;
      return { registryOffice: office, receiptDate: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`,
        receiptNo: number, purpose, status };
    },
  };
  const input = { propertyUid, ownerName: '가상 소유자' };
  const withoutContract = fixtureTransport([json(oneCase('15501'))]);
  const closed = await new IrosRegistryCollector(withoutContract.transport).checkApplications(input);
  assert.equal(closed.errorCode, 'schema_changed');
  assert.equal(closed.complete, false);

  async function persist(body: unknown) {
    const { transport, requestedPages } = fixtureTransport([json(body)]);
    const [job] = await claim();
    const outcome = await processCollectionClaim(
      rpc, new IrosRegistryCollector(transport, documentedFixtureContract), job, 1000, { ownerName: input.ownerName });
    assert.deepEqual(requestedPages, [1]);
    return outcome;
  }
  async function deliver() {
    return rpc<{ sent: number; cancelled: number; failed: number }[]>('registry_collection_deliver', { p_limit: 10 });
  }
  const cases = () => db.query('select receipt_no, status, purpose from public.registry_collected_cases');
  const events = async () => (await db.query('select registry_event_type from public.change_events order by registry_event_type')).rows;
  const inbox = async () => (await db.query(
    'select user_id, count(*)::int as count from public.notifications where registry_mock group by user_id order by user_id',
  )).rows;

  assert.equal(await persist(empty), 'ok');
  assert.deepEqual(await events(), []);
  assert.equal(await persist(oneCase('15501')), 'ok');
  assert.deepEqual((await cases()).rows, [{ receipt_no: '42', status: 'correction', purpose: '근저당권 설정' }]);
  assert.deepEqual(await events(), [{ registry_event_type: 'NEW_CASE' }]);
  assert.deepEqual(await deliver(), [{ sent: 2, cancelled: 0, failed: 0 }]);
  assert.deepEqual(await inbox(), [alice, bob].map(user_id => ({ user_id, count: 1 })));

  assert.equal(await persist(oneCase('15501')), 'ok');
  assert.deepEqual(await deliver(), [{ sent: 0, cancelled: 0, failed: 0 }]);
  const lastAccepted = (await db.query('select last_success_at from public.registry_collection_targets')).rows;
  assert.equal(await persist(oneCase('99999')), 'parse_error');
  const incomplete = oneCase('15503');
  incomplete.paginationInfo.totalRecordCount = 2;
  assert.equal(await persist(incomplete), 'partial_response');
  assert.deepEqual((await db.query('select last_success_at from public.registry_collection_targets')).rows, lastAccepted);
  assert.deepEqual(await deliver(), [{ sent: 0, cancelled: 0, failed: 0 }]);

  assert.equal(await persist(oneCase('15503')), 'ok');
  assert.deepEqual((await cases()).rows, [{ receipt_no: '42', status: 'completed', purpose: '근저당권 설정' }]);
  assert.deepEqual(await events(), [{ registry_event_type: 'NEW_CASE' }, { registry_event_type: 'STATUS_CHANGED' }]);
  assert.deepEqual(await deliver(), [{ sent: 2, cancelled: 0, failed: 0 }]);
  assert.deepEqual(await inbox(), [alice, bob].map(user_id => ({ user_id, count: 2 })));
  context.diagnostic('One fake case: 1 new event, 1 status change, 2 recipients; no repeat or malformed-response notifications');
});
