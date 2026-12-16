import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { parseManualRegistryResult, projectManualRegistryResult } from '../src/lib/monitor/manual-check.ts';
import { registryAlertPurposeCode } from '../src/lib/monitor/inbox.ts';

test('공유 여부와 무관하게 정확한 물건을 등록하고 확인된 사건은 한 개인과 법인의 받은알림에 나타난다', async context => {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  context.after(() => db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql', import.meta.url),'utf8'));
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file,dir),'utf8'));
  }
  const member = '00000000-0000-0000-0000-000000000001';
  const company = '00000000-0000-0000-0000-000000000002';
  const sharer = '00000000-0000-0000-0000-000000000003';
  const outsider = '00000000-0000-0000-0000-000000000004';
  const uid = (i: number) => '9000-0000-' + String(i).padStart(6,'0');
  const catalogId = 'iros:' + uid(111);
  const privateId = 'iros:' + uid(112);
  const clock1 = '2026-12-16T08:00:00Z';
  const clock2 = '2026-12-16T09:00:00Z';
  const openPurpose = '2026-12-16 | 901 | 근저당권 설정 | 접수';
  async function as(account: string) {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [account]);
    await db.exec('set role authenticated');
  }
  await db.query('insert into auth.users values ($1),($2),($3),($4)', [member,company,sharer,outsider]);
  await db.query("insert into public.point_ledger(user_id,delta,reason) values ($1,2900,'adjustment')",[company]);
  await db.query(`insert into public.properties(id,registry_unique_no,location_name,address,property_type,building_name,unit_name)
    values($1,$2,'공유 모의 단지','가상시 세입자로 101','집합건물','공유 모의 단지','101호'),
          ($3,$4,'보호 문서','가상시 비밀로 202','집합건물','보호 문서','202호')`,[catalogId,uid(111),privateId,uid(112)]);
  await db.query(`insert into public.registry_documents(property_id,uploaded_by,file_sha256,status,issued_at,summary_shared_at,owner_masked)
    values($1,$3,repeat('a',64),'published','2025-01-02','2025-01-03','개인정보 예시'),
          ($2,$3,repeat('b',64),'published','2025-01-02',null,'개인정보 예시')`,[catalogId,privateId,sharer]);
  await db.query(`insert into public.properties(id,registry_unique_no,location_name,address,property_type,building_name)
    select 'iros:9999-0000-'||lpad(i::text,6,'0'),'9999-0000-'||lpad(i::text,6,'0'),'가상시','가상시 최신로 '||i,'집합건물','별도 모의 단지'
    from generate_series(1,301) i;`);
  await db.query(`insert into public.registry_documents(property_id,uploaded_by,file_sha256,status,issued_at,summary_shared_at)
    select id,$1,md5(id)||md5(id),'published','2026-06-01','2026-06-01' from public.properties where id like 'iros:9999-0000-%'`,[sharer]);

  await as(member);
  assert.equal((await db.query('select id from public.list_shared_registry_summaries() where property_id=$1',[catalogId])).rows.length,0);
  const search = async (term: string) => (await db.query<{id: string; document_id: string}>(
    'select * from public.search_member_registry_catalog($1)',[term])).rows;
  const found = await search('세입자로   101');
  assert.equal(found.length,1);
  assert.equal(found[0].id,catalogId);
  assert.doesNotMatch(JSON.stringify(found),/개인정보 예시|file_sha|storage_path/);
  assert.equal((await search('90000000000111')).length,1);
  assert.equal((await search('비밀로')).length,0);
  assert.equal((await search('9000-0000-000112')).length,0);
  assert.equal((await search('%%')).length,0);
  assert.equal((await db.query<{o: string}>("select public.open_shared_registry_summary($1)->>'outcome' as o",[found[0].document_id])).rows[0].o,'ok');

  // No document exists for the watched home. Tracking uses the exact registry ID.
  const home = uid(100);
  const register = async (targets: string[]) => (await db.query<{added: number; points_charged: number}>('select * from public.register_watchlist_items($1)',[
    JSON.stringify(targets.map(target_id=>({target_id}))),
  ])).rows;
  assert.deepEqual(await register([home]),[{added:1,points_charged:0}]);
  assert.deepEqual((await db.query('select * from public.monitor_my_watch_status()')).rows,[]);
  await as(company);
  assert.equal((await register(Array.from({length:100},(_,i)=>uid(i+1))))[0].added,100);

  await db.exec('reset role');
  const publish = async (raw: string, checkedAt: string) => {
    const { rows: [prior] } = await db.query<{revision:number;last_success_at:Date|null;known_applications:{}}>(
      'select revision,last_success_at,known_applications from public.monitor_states where property_uid=$1',[home]);
    const parsed = parseManualRegistryResult(home,raw,checkedAt);
    assert.ok(parsed);
    const result = projectManualRegistryResult(parsed,prior?.known_applications ?? {},prior?.last_success_at?.toISOString() ?? null);
    await db.exec('set role service_role');
    try {
      return (await db.query<{notifications_created: number | string}>('select * from public.commit_manual_registry_check($1,$2,$3,$4,$5,$6)',[
        home,prior?.revision ?? 0,checkedAt,parsed.status,JSON.stringify(result.knownApplications),
        JSON.stringify(result.events.map(e=>({event_key:e.eventKey,kind:e.kind,purpose_code:registryAlertPurposeCode(e.application.purpose)}))),
      ])).rows[0];
    } finally { await db.exec('reset role'); }
  };
  assert.equal(Number((await publish('부동산 고유번호: ' + home + '\n해당 등기신청사건이 존재하지 않습니다.', clock1)).notifications_created),0);
  assert.equal(Number((await publish('부동산 고유번호: ' + home + '\n' + openPurpose,clock2)).notifications_created),2);
  assert.equal(Number((await publish(openPurpose,'2026-12-16T09:10:00Z')).notifications_created),0);
  for (const account of [member,company]) {
    await as(account);
    assert.deepEqual((await db.query('select property_id,event_type,purpose_code from public.registry_member_inbox()')).rows,
      [{property_id:home,event_type:'NEW_CASE',purpose_code:'mortgage_registration'}]);
  }
  await as(outsider);
  assert.deepEqual((await db.query('select * from public.registry_member_inbox()')).rows,[]);
  assert.equal(registryAlertPurposeCode('근저당권 설정 신청인 개인 이름'),null);
  assert.equal(parseManualRegistryResult(home,'부동산 고유번호: '+uid(101)+'\n'+openPurpose,clock2),null);
});
