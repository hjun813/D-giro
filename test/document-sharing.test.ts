import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import {
  canReadRegistryOriginal,
  hasRegistryShareAuthorization,
  registryDocumentTarget,
  REGISTRY_SHARE_MODE,
} from '../src/lib/document-sharing.ts';

const alice = '00000000-0000-0000-0000-000000000001';
const bob = '00000000-0000-0000-0000-000000000002';

test('explicit, non-duplicated approval is required for preview and publishing', () => {
  const form = new FormData();
  assert.equal(hasRegistryShareAuthorization(form, 'previewScope'), false);
  assert.equal(hasRegistryShareAuthorization(form, 'shareScope'), false);
  form.set('previewScope', REGISTRY_SHARE_MODE);
  assert.equal(hasRegistryShareAuthorization(form, 'previewScope'), true);
  assert.equal(hasRegistryShareAuthorization(form, 'shareScope'), false);
  form.set('shareScope', 'true');
  assert.equal(hasRegistryShareAuthorization(form, 'shareScope'), false);
  form.set('shareScope', REGISTRY_SHARE_MODE);
  assert.equal(hasRegistryShareAuthorization(form, 'shareScope'), true);
  form.append('shareScope', REGISTRY_SHARE_MODE);
  assert.equal(hasRegistryShareAuthorization(form, 'shareScope'), false);
});

test('a requested target must match the document and original path must belong to the signed-in uploader', () => {
  assert.equal(registryDocumentTarget('9000-0000-000001'), 'iros:9000-0000-000001');
  assert.equal(registryDocumentTarget('9000-0000-000001', 'iros:9000-0000-000002'), null);
  assert.equal(registryDocumentTarget(null, 'iros:9000-0000-000002'), null);
  const name = 'a'.repeat(64) + '.pdf';
  assert.equal(canReadRegistryOriginal({ uploaded_by: alice, storage_path: alice + '/' + name }, alice), true);
  assert.equal(canReadRegistryOriginal({ uploaded_by: alice, storage_path: alice + '/' + name }, bob), false);
  assert.equal(canReadRegistryOriginal({ uploaded_by: alice, storage_path: bob + '/' + name }, alice), false);
  assert.equal(canReadRegistryOriginal({ uploaded_by: alice, storage_path: alice + '/../' + name }, alice), false);
});

test('SQL hides legacy summaries and blocks cross-member PDF, direct inserts and anonymous summaries', async context => {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  context.after(() => db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql', import.meta.url), 'utf8'));
  await db.exec(`
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select, insert on storage.objects to authenticated;
    grant usage on schema public to anon;
  `);
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const name of (await readdir(migrations)).filter(file => file.endsWith('.sql')).sort()) {
    if (name === '0009_document_sharing_safety.sql') break;
    await db.exec(await readFile(new URL(name, migrations), 'utf8'));
  }

  await db.exec(`
    insert into auth.users values ('${alice}'), ('${bob}');
    grant insert, update on public.registry_documents, public.properties to authenticated;
    insert into public.properties (id, location_name, address, property_type, building_name)
      values ('legacy', '가상', '가상 주소 A', '건물', '가상 A'), ('shared', '가상', '가상 주소 B', '건물', '가상 B');
    insert into public.registry_documents
      (property_id, uploaded_by, file_sha256, storage_path, status, owner_masked, creditor)
      values ('legacy', '${alice}', 'legacy-fingerprint', '${alice}/legacy.pdf', 'published', '가상 소유자', '가상 권리자');
    insert into storage.objects (bucket_id, name)
      values ('registry-originals', '${alice}/legacy.pdf'), ('registry-originals', '${alice}/shared.pdf');
  `);
  await db.exec(await readFile(new URL('0009_document_sharing_safety.sql', migrations), 'utf8'));
  await db.exec(`
    insert into public.registry_documents
      (property_id, uploaded_by, file_sha256, storage_path, status, owner_masked, creditor, summary_shared_at)
      values ('shared', '${alice}', 'shared-fingerprint', '${alice}/shared.pdf', 'published',
        '가상 소유자', '가상 권리자', now());
    set role authenticated;
  `);
  const configure = (id: string) => db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await configure(bob);
  assert.deepEqual((await db.query('select id from public.properties order by id')).rows, [{ id: 'shared' }]);
  assert.deepEqual((await db.query('select id from public.registry_documents')).rows, []);
  assert.deepEqual((await db.query('select name from storage.objects')).rows, []);
  assert.deepEqual((await db.query('select property_id from public.list_shared_registry_summaries(null)')).rows,
    [{ property_id: 'shared' }]);
  assert.deepEqual(Object.keys((await db.query('select * from public.list_shared_registry_summaries(null)')).rows[0]).sort(),
    ['id', 'property_id', 'issued_at', 'created_at'].sort());
  assert.deepEqual((await db.query("select * from public.list_shared_registry_summaries('legacy')")).rows, []);
  await assert.rejects(db.query(
    "insert into public.registry_documents (property_id, uploaded_by, file_sha256, status, summary_shared_at) values ('shared',$1,'forge','published',now())", [bob]), /permission denied/);
  await assert.rejects(db.query(
    "insert into storage.objects (bucket_id, name) values ('registry-originals',$1)", [bob + '/forge.pdf']), /row-level security/);

  await configure(alice);
  assert.equal((await db.query('select id from public.registry_documents')).rows.length, 2);
  assert.equal((await db.query('select name from storage.objects')).rows.length, 2);
  await db.exec('reset role');
  await assert.rejects(db.query(
    "insert into public.registry_documents(property_id,uploaded_by,file_sha256,status,summary_shared_at) values ('iros:1146-2024-001001',$1,'demo','published',now())",
    [alice],
  ), /no_shared_registry_demo_check/);
  const { rows: extra } = await db.query<{ id: string }>(`
    insert into public.registry_documents
      (property_id, uploaded_by, file_sha256, status, issued_at, ownership_cause, mortgage_amount, summary_shared_at)
    select 'shared', $1, 'quota-' || n, 'published', now() - make_interval(days => 14 - n),
      '매매', 9000000, now() from generate_series(1,12) n
    returning id
  `, [alice]);
  const view = async (id: string) => (await db.query<{ details: any }>(
    'select public.open_shared_registry_summary($1) details', [id])).rows[0].details;
  const reward = async (id: string) => (await db.query<{ points: number }>(
    'select public.reward_registry_summary($1) points', [id])).rows[0].points;
  assert.equal(await reward(extra[10].id), 100);
  assert.equal(await reward(extra[10].id), 0);
  assert.equal(await reward(extra[9].id), 0);

  await db.exec('set role authenticated');
  await configure(bob);
  await assert.rejects(db.query("insert into public.point_ledger(user_id, delta, reason) values ($1,100,'adjustment')", [bob]), /permission denied/);
  await assert.rejects(db.query("select public.reward_registry_summary($1)", [extra[11].id]), /permission denied/);
  for (const [i, doc] of extra.slice(0, 10).entries()) {
    const details = await view(doc.id);
    assert.equal(details.outcome, 'ok');
    assert.equal(details.pointsCharged, 0);
    assert.equal(details.dailyViewsUsed, i + 1);
    assert.equal(details.mortgageAmount, 9000000);
  }
  assert.equal((await view(extra[0].id)).dailyViewsUsed, 10);
  assert.equal((await view(extra[10].id)).outcome, 'insufficient_points');
  await db.exec('reset role');
  await db.query("insert into public.point_ledger(user_id, delta, reason) values ($1,10,'adjustment')", [bob]);
  await db.exec('set role authenticated');
  const paid = await view(extra[10].id);
  assert.equal(paid.pointsCharged, 10);
  assert.equal(paid.dailyViewsUsed, 11);
  assert.equal((await view(extra[10].id)).pointsCharged, 0);
  assert.equal((await view(extra[11].id)).outcome, 'insufficient_points');
  await assert.rejects(db.query("delete from public.point_ledger where user_id=$1", [bob]), /permission denied/);
  await db.exec('reset role; set role anon;');
  await assert.rejects(db.query('select * from public.list_shared_registry_summaries(null)'), /permission denied/);
});

test('등기 요약 게시와 최초 포인트 적립은 같은 거래에서 커밋되고 보상 실패 시 함께 롤백된다', async context => {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  context.after(() => db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql', import.meta.url), 'utf8'));
  const base = new URL('../supabase/migrations/', import.meta.url);
  for (const name of ['0001_initial_schema.sql','0002_properties_insert_policy.sql','0003_points_and_pdf_viewer.sql',
    '0004_monitor_states.sql','0005_manual_registry_monitor.sql','0006_documents_delete_policy.sql','0007_registry_collection.sql',
    '0009_document_sharing_safety.sql','0013_atomic_registry_summary_publication.sql']) {
    await db.exec(await readFile(new URL(name, base), 'utf8'));
  }
  const owner = '00000000-0000-0000-0000-000000000001';
  const target = 'iros:9000-0000-000011';
  await db.query('insert into auth.users values ($1)', [owner]);
  await db.query('insert into public.properties(id,location_name,registry_unique_no,address,property_type,building_name) values ($1,$2,$3,$4,$5,$2)', [target,'모의 등기','9000-0000-000011','모의로 11','집합건물']);
  const record = (char: string, issued_at: string) => ({
    property_id: target, uploaded_by: owner, file_sha256: char.repeat(64),
    storage_path: owner + '/00000000-0000-0000-0000-000000000777.pdf',
    pii_safe: true, issued_at, ownership_cause: '매매',
  });
  const publish = async (payload: object) => (await db.query<{ result: { pointsAwarded: number; document: object } }>(
    'select public.publish_registry_summary($1) as result', [JSON.stringify(payload)],
  )).rows[0].result;
  await db.exec('set role service_role');
  assert.equal((await publish(record('a','2026-12-10T00:00:00Z'))).pointsAwarded,100);
  assert.equal((await publish(record('b','2026-12-09T00:00:00Z'))).pointsAwarded,0);
  await db.exec(`reset role;
    create function public.test_reject_reward() returns trigger language plpgsql as $$
    begin if new.reason = 'upload_reward' then raise exception 'fixture ledger failed'; end if; return new; end $$;
    create trigger test_reject_reward_before before insert on public.point_ledger for each row execute function public.test_reject_reward();
  `);
  await db.exec('set role service_role');
  await assert.rejects(publish(record('c','2026-12-12T00:00:00Z')), /fixture ledger failed/);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select count(*)::int as count from public.registry_documents')).rows, [{count:2}]);
  assert.deepEqual((await db.query("select sum(delta)::int as points from public.point_ledger where reason='upload_reward'")).rows, [{points:100}]);
  await db.exec('set role authenticated');
  await assert.rejects(publish(record('d','2026-12-13T00:00:00Z')), /permission denied/);
});
