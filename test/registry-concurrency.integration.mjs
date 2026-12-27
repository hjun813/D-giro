import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { test } from 'node:test';
import pg from 'pg';

const { Client } = pg;

test('네이티브 PostgreSQL의 두 독립 연결이 임대 및 앱 알림 행으로 경합을 해소한다', async () => {
  const config = new URL(process.env.REGISTRY_TEST_PG_URL);
  if (!['postgres:', 'postgresql:'].includes(config.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(config.hostname)) {
    throw new Error('Use an isolated loopback PostgreSQL instance');
  }
  const database = `registry_verify_${randomBytes(8).toString('hex')}`;
  const maintenance = new Client({ connectionString: config.toString(), connectionTimeoutMillis: 4000 });
  await maintenance.connect();
  const clients = [];
  let created = false;
  try {
    await maintenance.query(`create database ${database}`);
    created = true;
    config.pathname = `/${database}`;
    for (let index = 0; index < 2; index += 1) {
      const client = new Client({ connectionString: config.toString(), connectionTimeoutMillis: 4000 });
      clients.push(client);
      await client.connect();
    }
    const [workerA, workerB] = clients;
    await workerA.query(await readFile(new URL('./registry-test-platform.sql', import.meta.url), 'utf8'));
    const migrations = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(entry => entry.endsWith('.sql')).sort()) {
      await workerA.query(await readFile(new URL(file, migrations), 'utf8'));
    }
    await workerA.query(`
      insert into auth.users values ('00000000-0000-0000-0000-000000000001');
      insert into public.watchlists (user_id, target_id) values ('00000000-0000-0000-0000-000000000001', '9000-0000-000001');
      select public.registry_collection_sync();
    `);
    const args = [new Date(Date.now() - 300_000), new Date(Date.now() + 300_000)];
    const claim = 'select * from public.registry_collection_claim($1,$2,0)';
    const finish = "select public.registry_collection_finish($1,'ok',clock_timestamp(),$2) as result";
    await workerA.query('begin');
    const { rows: [first] } = await workerA.query(claim, args);
    const { rows: [{ pid }] } = await workerB.query('select pg_backend_pid() as pid');
    const competingClaim = workerB.query(claim, args);
    let blocked = false;
    for (let index = 0; index < 40 && !blocked; index += 1) {
      const result = await workerA.query(
        "select wait_event_type = 'Lock' as blocked from pg_stat_activity where pid=$1", [pid]);
      blocked = result.rows[0].blocked === true;
      if (!blocked) await setTimeout(20);
    }
    await workerA.query('commit');
    assert.equal(blocked, true);
    assert.deepEqual((await competingClaim).rows, []);
    assert.equal((await workerA.query(finish, [first.run_id, '[]'])).rows[0].result, 'ok');

    args[0] = new Date(+args[0] + 1000);
    const { rows: [second] } = await workerA.query(claim, args);
    const cases = JSON.stringify([{
      office: 'mock office', receipt_date: '2026-12-07', receipt_no: '1', purpose: '가압류',
      status: 'received', priority: 'very_high', ownership_transfer: false,
    }]);
    const results = await Promise.all(clients.map(client => client.query(finish, [second.run_id, cases])));
    assert.deepEqual(results.map(result => result.rows[0].result).sort(), ['already_finished', 'ok']);
    await workerA.query('begin');
    const deliver = 'select * from public.registry_collection_deliver(10)';
    assert.deepEqual((await workerA.query(deliver)).rows, [{ sent: 1, cancelled: 0, failed: 0 }]);
    assert.deepEqual((await workerB.query(deliver)).rows, [{ sent: 0, cancelled: 0, failed: 0 }]);
    await workerA.query('commit');
    assert.deepEqual((await workerB.query('select count(*)::int as count from public.notifications where registry_mock')).rows,
      [{ count: 1 }]);
  } finally {
    await Promise.allSettled(clients.map(client => client.end()));
    try {
      if (created) await maintenance.query(`drop database ${database}`);
    } finally {
      await maintenance.end();
    }
  }
});
