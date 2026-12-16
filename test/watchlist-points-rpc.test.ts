import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

test('관심 물건 등록 RPC는 중복을 제외하며 실제 포인트 차감과 등록을 함께 처리한다', async context => {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  context.after(() => db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql', import.meta.url), 'utf8'));
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter(f => /^000[1-7]/.test(f)).sort()) {
    await db.exec(await readFile(new URL(file, dir), 'utf8'));
  }
  await db.exec(await readFile(new URL('0010_watchlist_registration_points.sql', dir), 'utf8'));
  const actor = '00000000-0000-0000-0000-000000000001';
  await db.query('insert into auth.users(id) values ($1)', [actor]);
  await db.query("insert into public.point_ledger(user_id,delta,reason) values ($1,60,'welcome')", [actor]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  await db.exec('set role authenticated');
  async function register(...uids: string[]) {
    return (await db.query('select * from public.register_watchlist_items($1)', [
      JSON.stringify(uids.map(target_id => ({ target_id, memo: '테스트 메모' }))),
    ])).rows;
  }
  assert.deepEqual(await register('90000000000001'), [{ added: 1, points_charged: 0 }]);
  assert.deepEqual(await register('iros:9000-0000-000001', '90000000000002', '90000000000002'), [{ added: 1, points_charged: 30 }]);
  await assert.rejects(register('90000000000003', '90000000000004'), /watchlist_points_insufficient/);
  assert.deepEqual(await register('90000000000003'), [{ added: 1, points_charged: 30 }]);
  assert.deepEqual(await register('90000000000003'), [{ added: 0, points_charged: 0 }]);
  await assert.rejects(db.query('insert into public.watchlists(user_id,target_id) values ($1,$2)', [actor,'90000000000004']), /permission denied/);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select count(*)::int as count from public.watchlists')).rows, [{ count: 3 }]);
  assert.deepEqual((await db.query("select delta from public.point_ledger where reason = 'monitor_subscribe'")).rows, [{ delta: -30 }, { delta: -30 }]);
});
