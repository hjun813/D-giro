import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { approvedIrosOrigin, parseApprovedIrosPlan, parseApprovedIrosProbe, runApprovedIrosDay } from '../src/lib/monitor/authorized-iros-pilot.ts';
import type { RegistryRpc } from '../src/lib/monitor/collection-worker.ts';

const propertyUid='9000-0000-000001';
const conditionKey='scope-fixture';
const future = () => new Date(Date.now()+86_400_000).toISOString();
function config() {
  return {
    version:1, propertyUid, ownerName:'가상 소유자', conditionKey,
    authorization:{origin:approvedIrosOrigin,expiresAt:future(),approvedByOperator:true,approvalReference:'fixture approval',
      allowsWeekdayScheduledLookup:true, allowsSingleDiagnostic:true},
    verifiedCaseContract:{
      verifiedResponseReference:'fixture sample',successResult:'FIXTURE_ONLY_OK',
      fields:{office:'office',receiptDate:'date',receiptNo:'number',purpose:'purpose',status:'status'},
      statuses:{received:'received'},
    },
  };
}

test('운영 예약·단건 진단 승인은 분리되고 미확인 계약은 예약 실행 전에 거부한다', ()=>{
  const plan=config();
  assert.ok(parseApprovedIrosPlan(plan));
  assert.equal(parseApprovedIrosPlan({...plan,verifiedCaseContract:undefined}),null);
  assert.ok(parseApprovedIrosProbe({...plan,verifiedCaseContract:undefined}));
  assert.equal(parseApprovedIrosPlan({...plan,authorization:{...plan.authorization,allowsWeekdayScheduledLookup:false}}),null);
  assert.equal(parseApprovedIrosProbe({...plan,authorization:{...plan.authorization,allowsSingleDiagnostic:false}}),null);
  assert.equal(parseApprovedIrosPlan({...plan,conditionKey:'default'}),null);
  assert.equal(parseApprovedIrosPlan({...plan,authorization:{...plan.authorization,expiresAt:'2023-01-01T00:00:00Z'}}),null);
});

test('승인 실행은 DB claim 후에만 브라우저를 열고, 사건 원문을 저장하지 않으며 세션을 닫는다', async ()=>{
  const plan=parseApprovedIrosPlan(config())!;
  let launches=0, calls=0, closed=0;
  let finished:Record<string,unknown>|undefined;
  let eligible=false;
  const rpc:RegistryRpc=async <T>(name: string,args?:Record<string,unknown>)=>{
    if(name==='claim_approved_registry_day') return (eligible?'fixture-run':null) as T;
    assert.equal(name,'finish_approved_registry_day');
    finished=args; return 0 as T;
  };
  const launch=async ()=>{
    launches++;
    return {close:async()=>{closed++;},transport:{
      inspectSession:async()=> 'authenticated' as const,
      queryPage:async ()=>{
        calls++;
        return {kind:'json' as const,body:{
          result:'FIXTURE_ONLY_OK',paginationInfo:{currentPageNo:1,recordCountPerPage:10,totalRecordCount:1,totalPageCount:1},
          applCsprCsList:[{office:'모의 등기국',date:'20260102',number:'123456',purpose:'근저당권 설정',status:'received',name:'원문 정보'}],
        }};
      },
    }};
  };
  assert.deepEqual(await runApprovedIrosDay(plan,rpc,launch),{status:'no_eligible_claim',alerts:0});
  assert.deepEqual([launches,calls,closed],[0,0,0]);
  eligible=true;
  assert.deepEqual(await runApprovedIrosDay(plan,rpc,launch),{status:'ok',alerts:0});
  assert.deepEqual([launches,calls,closed],[1,1,1]);
  assert.match(JSON.stringify(finished?.p_cases),/mortgage_registration/);
  assert.doesNotMatch(JSON.stringify(finished?.p_cases),/123456|가상 소유자|모의 등기국|원문 정보/);
});

test('격리 SQL: 승인된 같은 조회 조건만 하루 1회, 0건 기준 다음 사건 수신, 차단 시 중지', async t=>{
  const db=await PGlite.create({extensions:{pgcrypto}});
  t.after(()=>db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql',import.meta.url),'utf8'));
  const dir=new URL('../supabase/migrations/',import.meta.url);
  for(const m of (await readdir(dir)).filter(n=>n.endsWith('.sql')).sort()){
    await db.exec(await readFile(new URL(m,dir),'utf8'));
  }
  await db.exec(`create function public.fixture_approved_live_clock() returns timestamptz
     language sql stable as $$select current_setting('fixture.clock')::timestamptz$$;`);
  for (const signature of [
    'public.claim_approved_registry_day(text,text)',
    'public.finish_approved_registry_day(uuid,text,timestamptz,jsonb)',
  ]) {
    const {rows:[row]}=await db.query<{definition:string}>('select pg_get_functiondef($1::regprocedure) as definition',[signature]);
    await db.exec(row.definition.replaceAll('pg_catalog.clock_timestamp()', 'public.fixture_approved_live_clock()'));
  }
  const members=['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003'];
  for(const [i,id] of members.entries()){
    await db.query('insert into auth.users values($1)',[id]);
    await db.query('insert into public.watchlists(user_id,target_id) values($1,$2)',[id,propertyUid]);
    await db.query('insert into public.registry_watch_conditions values($1,$2,$3)',[id,propertyUid,i<2?conditionKey:'scope-other']);
  }
  await db.exec('set role service_role');
  const clock=async (value:string)=> db.query("select set_config('fixture.clock',$1,false)",[value]);
  const claim=async (key=conditionKey)=>(await db.query<{run:string|null}>('select public.claim_approved_registry_day($1,$2) as run',[propertyUid,key])).rows[0].run;
  const finish=async (id:string,result:string,observed:string|null,rows:unknown[]|null)=>(await db.query<{n:number}>(
    'select public.finish_approved_registry_day($1,$2,$3,$4) as n',[id,result,observed,JSON.stringify(rows)],
  )).rows[0].n;
  const day1='2030-06-03T18:30:00+09:00',day2='2030-06-04T18:30:00+09:00',day3='2030-06-05T18:30:00+09:00',day4='2030-06-06T18:30:00+09:00';
  await clock('2030-06-03T18:29:00+09:00');
  assert.equal(await claim(),null);
  await clock(day1);
  assert.equal(await claim('default'),null);
  const baseline=await claim(); assert.ok(baseline);
  assert.equal(await claim(),null);
  assert.equal(await finish(baseline,'ok',day1,[]),0);
  await clock(day2);
  const run=await claim(); assert.ok(run);
  const rows=[{case_key:'a'.repeat(64),status:'received',purpose_code:'mortgage_registration'}];
  assert.equal(await finish(run,'ok',day2,rows),2);
  assert.equal(await finish(run,'ok',day2,rows),0);
  await clock(day3);
  const blocked=await claim(); assert.ok(blocked);
  assert.equal(await finish(blocked,'session_expired',null,null),0);
  await clock(day4);
  assert.equal(await claim(),null);
  await db.query('select public.resume_approved_registry_scope($1,$2)',[propertyUid,conditionKey]);
  const resumed=await claim(); assert.ok(resumed);
  assert.equal(await finish(resumed,'ok',day4,rows),0);
  await db.exec('reset role');
  const saved=(await db.query('select user_id,registry_mock from public.notifications order by user_id')).rows;
  assert.deepEqual(saved,members.slice(0,2).map(user_id=>({user_id,registry_mock:false})));
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[members[0]]);
  await db.exec('set role authenticated');
  assert.deepEqual((await db.query('select purpose_code from public.registry_member_inbox()')).rows,[{purpose_code:'mortgage_registration'}]);
  await assert.rejects(claim(),/permission denied/);
});
