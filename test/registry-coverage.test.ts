import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

test('포인트 순환: 첫 물건 무료, 100개 공유 포인트로 등록, 만료 알림 중지, 승인 연장만 차감', async context => {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  context.after(() => db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql', import.meta.url), 'utf8'));
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter(x => x.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, dir), 'utf8'));
  }
  const actor = '00000000-0000-0000-0000-000000000001';
  const other = '00000000-0000-0000-0000-000000000002';
  const home = '9000-0000-000001';
  const paused = '9000-0000-000002';
  const active = '9000-0000-000003';
  const midnight = '2026-12-16T09:30:00Z';
  await db.query('insert into auth.users values ($1),($2)', [actor, other]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  await db.exec('set role authenticated');
  const points = async () => (await db.query('select public.registry_member_balance()::int as points')).rows;
  const register = async (count: number) => (await db.query('select * from public.register_watchlist_items($1)', [
    JSON.stringify(Array.from({ length: count }, (_, i) => ({ target_id: `9000-0000-${String(i+1).padStart(6,'0')}` }))),
  ])).rows;
  assert.deepEqual(await points(), [{ points: 100 }]);
  await assert.rejects(register(100), /watchlist_points_insufficient/);
  assert.deepEqual((await db.query('select count(*)::int as count from public.watchlists')).rows, [{ count: 0 }]);
  await assert.rejects(db.query("insert into public.point_ledger(user_id,delta,reason) values ($1,90000,'welcome')",[actor]), /permission denied/);
  await db.exec('reset role');
  await db.query("insert into public.point_ledger(user_id,delta,reason) values ($1,2900,'adjustment')", [actor]);
  await db.exec('set role authenticated');
  assert.deepEqual(await register(100), [{ added: 100, points_charged: 2970 }]);
  assert.deepEqual(await register(100), [{ added: 0, points_charged: 0 }]);
  assert.deepEqual(await points(), [{ points: 30 }]);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select alert_plan, count(*)::int as count from public.watchlists group by alert_plan order by alert_plan')).rows,
    [{ alert_plan: 'free', count: 1 }, { alert_plan: 'paid', count: 99 }]);
  await db.query('update public.watchlists set alert_paid_until = now() - interval \'1 day\' where user_id=$1 and target_id=$2', [actor, 'iros:' + paused]);
  assert.deepEqual((await db.query('select count(*)::int as count from public.registry_collection_subscriptions')).rows, [{ count: 99 }]);
  assert.deepEqual((await db.query('select count(*)::int as count from public.watchlists')).rows, [{ count: 100 }]);

  const manual = async (uid: string) => {
    const value = await db.query(
      `select notifications_created::int as alerts from public.commit_manual_registry_check($1,0,$2,'ok','{}','[{"event_key":"fixture","kind":"received"}]')`,
      [uid, midnight],
    );
    return value.rows;
  };
  assert.deepEqual(await manual(home), [{ alerts: 1 }]);
  assert.deepEqual(await manual(paused), [{ alerts: 0 }]);
  assert.deepEqual(await manual(active), [{ alerts: 1 }]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.renew_registry_alerts(null,2)'), /watchlist_renew_scope_changed/);
  assert.deepEqual((await db.query('select * from public.renew_registry_alerts(null,1)')).rows, [{ renewed: 1, points_charged: 30 }]);
  await assert.rejects(db.query('select * from public.renew_registry_alerts(null,1)'), /watchlist_renew_scope_changed/);
  assert.deepEqual(await points(), [{ points: 0 }]);
  assert.deepEqual((await db.query('select count(*)::int as count from public.registry_member_inbox()')).rows, [{ count: 2 }]);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select count(*)::int as count from public.registry_collection_subscriptions')).rows, [{ count: 100 }]);
});
