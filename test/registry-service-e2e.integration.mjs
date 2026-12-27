import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { keys, people, sessionCookie, startFixtureGateway } from './fixtures/service-e2e/local-gateway.mjs';
import { syntheticRegistryPdf } from './fixtures/service-e2e/synthetic-pdf.mjs';

const uid = n => '9000-0000-' + String(n).padStart(6,'0');
const pid = n => 'iros:' + uid(n);
const dateKst = date => new Date(+date+9*3600000).toISOString().slice(0,16);
const headers = { 'Content-Type':'application/json' };
const fixturesUrl = new URL('../',import.meta.url);

async function reservePort() {
  const socket=createServer();
  await new Promise((resolve,reject)=>socket.listen(0,'127.0.0.1',resolve).once('error',reject));
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  return port;
}

test('actual Next service + isolated SQL: authorized sharing and reading, business 100, manual event visible to eligible subscribers', { timeout:140000 }, async t=>{
  const gateway=await startFixtureGateway();
  const port=await reservePort();
  const base='http://127.0.0.1:'+port;
  const proc=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-H','127.0.0.1','-p',String(port)],{
    cwd:fixturesUrl, detached:true, stdio:['ignore','pipe','pipe'],
    env:{...process.env,NEXT_TELEMETRY_DISABLED:'1', NEXT_PUBLIC_SUPABASE_URL:gateway.origin,
      NEXT_PUBLIC_SUPABASE_ANON_KEY:keys.anon,SUPABASE_SERVICE_ROLE_KEY:keys.service},
  });
  let log='';
  proc.stdout.on('data',x=>log=(log+x).slice(-10000));
  proc.stderr.on('data',x=>log=(log+x).slice(-10000));
  let browser;
  try{
    for(let i=0;;i++){
      if(proc.exitCode!==null || i===120) throw Error('Next did not start: '+log);
      try{if((await fetch(base+'/api/session')).ok)break;}catch{}
      await delay(250);
    }
    browser=await chromium.launch({executablePath:process.env.REGISTRY_BROWSER_BIN,headless:true,args:['--no-sandbox']});
    const pageFor=async user=>{
      const context=await browser.newContext();
      // Do not mock any app requests: send all same-origin traffic to the real
      // Next handlers. Block unrelated browser traffic (maps/assets) in isolation.
      await context.route('**/*', route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
      await context.addCookies([{name:'deunggiro_entered',value:'1',url:base},
        {name:'sb-127-auth-token',value:sessionCookie(user),url:base}]);
      const page=await context.newPage();
      page.setDefaultTimeout(18000);
      await page.addInitScript(id=>localStorage.setItem('deunggiro-tutorial-seen:'+id,'1'),user.id);
      await page.goto(base+'/search');
      await page.getByRole('navigation',{name:'주요 메뉴'}).waitFor();
      return page;
    };
    // Existing production-style PNU alias: uploading must preserve the legacy identity.
    const legacyId = 'legacy-pnu-fixture';
    await gateway.db.query(
      'insert into public.properties(id,registry_unique_no,location_name,address,property_type,building_name) values($1,$2,$3,$4,$5,$6)',
      [legacyId,uid(1), 'fixture', '테스트특별시 모의동 99', '집합건물', '모의아파트'],
    );
    const publisher=await pageFor(people.publisher);
    await publisher.getByRole('button',{name:'등기 공유하기',exact:true}).first().click();
    await publisher.getByRole('checkbox',{name:/이 파일을 제출할 권한/}).check();
    await publisher.locator('input[type=file]').setInputFiles({
      name:'synthetic-registry.pdf',mimeType:'application/pdf',buffer:syntheticRegistryPdf(),
    });
    await publisher.getByText('기본 검사를 통과했어요. 공유 범위를 확인해 주세요.',{exact:true}).waitFor();
    await publisher.getByRole('checkbox',{name:/목록의 준비된 문서를 검토/}).check();
    const publishedResponse=publisher.waitForResponse(r=>new URL(r.url()).pathname==='/api/documents'&&r.request().method()==='POST');
    await publisher.getByRole('button',{name:/1건 일괄 공유/}).click();
    const publication=await publishedResponse;
    const published=await publication.json();
    assert.equal(publication.status(),201,JSON.stringify(published));
    assert.equal(published.propertyId,legacyId);
    const originals=[...gateway.originals.values()];
    assert.equal(originals.length,1);
    assert.deepEqual(originals[0],syntheticRegistryPdf());
    const docId=published.document.id;
    assert.equal((await gateway.db.query('select count(*)::int AS n from public.registry_documents where summary_shared_at is not null')).rows[0].n,1);
    t.diagnostic('Publisher used real upload UI, parser, Storage gateway and publication SQL.');

    const personal=await pageFor(people.personal);
    await personal.getByRole('searchbox',{name:'등기부등본 검색'}).fill(uid(1).replaceAll('-',''));
    const searched=personal.waitForResponse(r=>new URL(r.url()).pathname==='/api/documents/search');
    await personal.getByRole('search').getByRole('button',{name:'검색',exact:true}).click();
    const result=(await (await searched).json());
    assert.deepEqual(result.properties.map(row=>row.id),[legacyId]);
    await personal.getByText('모의아파트',{exact:false}).first().click();
    await personal.getByRole('button',{name:'등기 요약 열람',exact:true}).first().click();
    await personal.getByRole('region',{name:'열람한 등기 요약'}).getByText('50,000,000원').waitFor();
    assert.equal((await personal.request.get(base+'/api/documents/'+docId+'/file')).status(),404);
    assert.equal(await personal.getByRole('link',{name:/원문 PDF|등기부등본 PDF/}).count(),0);
    await personal.getByRole('button',{name:/변동 알림 켜기/}).filter({visible:true}).first().click();
    await personal.getByText(/관심 물건으로 등록했어요/).waitFor();
    await personal.keyboard.press('Escape');

    const corporate=await pageFor(people.corporate);
    await corporate.getByRole('button',{name:/내 관리 물건/}).first().click();
    await corporate.getByRole('button',{name:/고유번호 일괄 등록/}).first().click();
    await corporate.getByRole('textbox',{name:'일괄 등록할 부동산 고유번호와 메모'})
      .fill(Array.from({length:100},(_,i)=>uid(i+1)+', 모의 고객 물건 '+(i+1)).join('\n'));
    await corporate.getByRole('button',{name:'일괄 등록하기',exact:true}).click();
    await corporate.getByText(/100건을 새로 등록했어요/).waitFor();

    const watches=(await gateway.db.query(
      'select user_id, count(*)::int AS n from public.watchlists group by user_id order by user_id',
    )).rows;
    assert.deepEqual(watches,[{user_id:people.personal.id,n:1},{user_id:people.corporate.id,n:100}]);
    const interests=await (await corporate.request.get(base+'/api/watchlist')).json();
    assert.equal(interests.items.length,100);
    assert.ok(interests.items.some(row=>row.targetId===pid(100)));
    const before=await (await personal.request.get(base+'/api/monitor/notifications')).json();
    assert.deepEqual(before.notifications,[]);
    t.diagnostic('Authenticated personal and corporate accounts saved 1 and 100 independent watches.');

    const admin=await pageFor(people.admin);
    const ingest=async (n,rawText,checkedAt)=>{
      const r=await admin.request.post(base+'/api/monitor/ingest',{headers,data:{propertyUid:uid(n),rawText,confirmed:true,checkedAt}});
      const result=await r.json();
      assert.equal(r.status(),200,JSON.stringify(result));
      return result;
    };
    const memberDenied=await personal.request.post(base+'/api/monitor/ingest',{headers,data:{}});
    assert.equal(memberDenied.status(),403);
    const clock=new Date();
    const first=dateKst(new Date(+clock-2*60000));
    const second=dateKst(new Date(+clock-60000));
    for(const n of [1,100]) {
      const baseRow=await ingest(n,'부동산 고유번호: '+uid(n)+'\n검색 결과가 없습니다.',first);
      assert.equal(baseRow.baseline,true);
      assert.equal(baseRow.notificationsCreated,0);
      const raw='부동산 고유번호: '+uid(n)+'\n2025-12-01 | '+(4200+n)+' | 근저당권설정 | 접수';
      const observed=await ingest(n,raw,second);
      assert.equal(observed.eventsCreated,1);
      assert.equal(observed.notificationsCreated,n===1?2:1);
      const repeated=await ingest(n,raw,second);
      assert.equal(repeated.eventsCreated,0);
      assert.equal(repeated.notificationsCreated,0);
    }
    const inbox=async page=>(await (await page.request.get(base+'/api/monitor/notifications')).json()).notifications;
    assert.deepEqual((await inbox(personal)).map(row=>[row.propertyId,row.purposeCode]),[[uid(1),'mortgage_registration']]);
    assert.deepEqual((await inbox(corporate)).map(row=>row.propertyId).sort(),[uid(1),uid(100)]);
    const outsider=await pageFor(people.outsider);
    assert.deepEqual(await inbox(outsider),[]);
    assert.equal((await gateway.db.query('select count(*)::int AS n from public.notifications')).rows[0].n,3);

    for (const [member,expected] of [[personal,1],[corporate,2]]){
      await member.reload();
      await member.getByRole('navigation',{name:'주요 메뉴'}).getByRole('button',{name:/^알림/}).click();
      const alert=member.getByRole('button',{name:'해당 물건 확인'});
      await alert.first().waitFor();
      assert.equal(await alert.count(),expected);
      assert.equal(await member.getByText(/근저당권 설정.*새 등기신청 사건/).count(),expected);
    }
    await personal.getByRole('button',{name:'해당 물건 확인'}).click();
    await personal.getByRole('dialog').getByText(/모의아파트/).first().waitFor();
    t.diagnostic('Manual ingest route produced two events and three eligible, visible alert rows; repeat added none; unrelated member saw none.');
  }catch(error){
    t.diagnostic('Next output: '+log);
    throw error;
  }finally{
    await browser?.close();
    if(proc.pid) try{ process.platform==='win32' ? proc.kill() : process.kill(-proc.pid,'SIGTERM'); }catch{}
    await gateway.close();
  }
});
