import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { describeRegistryAlert, encodeInboxCursor, parseInboxCursor } from '../src/lib/monitor/inbox.ts';

test('알림 커서는 동일 시각의 UUID 순서와 마이크로초를 보존한다', () => {
  const cursor = { createdAt: '2026-12-16T09:30:00.123456+00:00', id: '00000000-0000-0000-0000-000000000001' };
  const encoded = encodeInboxCursor(cursor);
  assert.deepEqual(parseInboxCursor(encoded), cursor);
  assert.equal(parseInboxCursor(encoded + '~extra'), null);
  assert.equal(parseInboxCursor('undefined'), null);
  assert.equal(parseInboxCursor('2026-12-16T09:30:00Z~invalid'), null);
  assert.equal(parseInboxCursor('2026-12-16T09:30:00Z'), null);
});

test('근저당 신청 접수는 완료로 표시하지 않고 임의의 원문을 노출하지 않는다', () => {
  assert.match(describeRegistryAlert('received', 'NEW_CASE', 'mortgage_registration').message, /근저당권 설정.*접수만으로/);
  assert.equal(describeRegistryAlert('received', 'STATUS_CHANGED').label, '처리 상태 변경');
  assert.equal(describeRegistryAlert('completed', 'STATUS_CHANGED').label, '등기 처리 완료');
  assert.equal(describeRegistryAlert('received', 'PURPOSE_CHANGED').label, '신청 목적 변경');
  assert.doesNotMatch(describeRegistryAlert('received', 'NEW_CASE', 'private owner 문자열').message, /private/);
  assert.doesNotMatch(describeRegistryAlert('received', 'NEW_CASE', '__proto__').message, /object Object/);
});

test('DB 알림함: 105건을 끝까지 조회하며 타 회원·모의 알림·민감한 상세는 보이지 않는다', async context => {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  context.after(() => db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql', import.meta.url), 'utf8'));
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter(x => x.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, dir), 'utf8'));
  }
  const alice = '00000000-0000-0000-0000-000000000001';
  const bob = '00000000-0000-0000-0000-000000000002';
  const subject = '9000-0000-000001';
  const other = '9000-0000-000002';
  const fake = '9000-0000-000003';
  const created = '2026-12-16T09:30:00.123456+00:00';

  await db.query('insert into auth.users values ($1), ($2)', [alice, bob]);
  const { rows: [source] } = await db.query<{ id: string }>(`
    insert into public.change_events (property_id, external_event_key, kind, provider, observed_at, registry_event_type, registry_details)
    values ($1, 'test-private-case-key', 'received', 'test-fixture', $2, 'STATUS_CHANGED',
            '{"current":{"purpose":"근저당권 설정"},"owner":"절대 노출하지 말 이름"}')
    returning id
  `, [subject, created]);
  await db.query(`insert into public.notifications (user_id, property_id, kind, created_at)
    select $1, $2, 'received', $3 from generate_series(1,104)`, [alice, subject, created]);
  await db.query(`insert into public.notifications (user_id, property_id, event_id, kind, created_at) values
    ($1, $2, $3, 'received', $4)`, [alice, subject, source.id, created]);
  await db.query(`insert into public.notifications (user_id, property_id, kind, registry_mock) values
    ($1, $3, 'received', true), ($2, $4, 'received', false)`, [alice, bob, fake, other]);

  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [alice]);
  await db.exec('set role authenticated');
  type PageRow = { id: string; property_id: string; created_at: Date; event_type: string; purpose_code: string };
  const first = await db.query<PageRow & { at_exact: string }>(`
    select *, created_at::text as at_exact from public.registry_member_inbox(null,null,100)
  `);
  assert.equal(first.rows.length, 100);
  const last = first.rows.at(-1)!;
  const second = await db.query<PageRow>('select * from public.registry_member_inbox($1,$2,100)', [last.at_exact, last.id]);
  assert.equal(second.rows.length, 5);
  const all = [...first.rows, ...second.rows];
  assert.equal(new Set(all.map(row => row.id)).size, 105);
  assert.ok(all.every(row => row.property_id === subject));
  assert.equal(all.find(row => row.event_type === 'STATUS_CHANGED')?.purpose_code, 'mortgage_registration');
  assert.doesNotMatch(JSON.stringify(all), /절대 노출|test-private-case-key/);
  await assert.rejects(db.query('select * from public.change_events'), /permission denied/);
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [bob]);
  await db.exec('set role authenticated');
  assert.deepEqual((await db.query('select property_id from public.registry_member_inbox()')).rows, [{ property_id: other }]);
  await db.exec('reset role; set role anon;');
  await assert.rejects(db.query('select * from public.registry_member_inbox()'), /permission denied/);
});
