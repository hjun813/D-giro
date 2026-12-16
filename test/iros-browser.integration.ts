import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { test, type TestContext } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { collect } from '../src/lib/monitor/collection-result.ts';
import { processCollectionClaim, type RegistryRpc } from '../src/lib/monitor/collection-worker.ts';
import { PlaywrightIrosTransport } from '../src/lib/monitor/providers/iros-browser-transport.ts';
import { IrosRegistryCollector } from '../src/lib/monitor/providers/iros-provider.ts';
import { createIrosPortalFlow } from '../src/lib/monitor/providers/iros-portal.ts';
import { lookupIrosOnce, lookupConditions } from '../src/lib/monitor/providers/iros-once.ts';
import { startIrosFixture, writeJson } from './fixtures/iros/browser.ts';
import { readIrosFixtures, syntheticCaseContract } from './fixtures/iros/support.ts';

const account = {
  propertyUid: '9000-0000-000001', ownerName: '가상 소유자', propertyType: '집합건물',
};
const { empty, pages } = await readIrosFixtures();
const channel = process.env.IROS_FIXTURE_BROWSER === 'msedge' ? 'msedge' : 'chrome';
const headless = process.env.IROS_FIXTURE_HEADED !== '1';
async function fixture(context: TestContext, initialResponse: (response: ServerResponse) => void,
  timeout = 2500, propertyResult: Parameters<typeof startIrosFixture>[1] = 'matching') {
  const local = await startIrosFixture(initialResponse, propertyResult);
  context.after(local.close);
  const preparedConditions: { uid: string; propertyType: string | undefined }[] = [];
  const portal = createIrosPortalFlow(new URL(local.startUrl).origin, 2000);
  const browser = await PlaywrightIrosTransport.launch({
    mode: 'fixture', channel, headless, lookupTimeoutMs: timeout, startUrl: local.startUrl,
    flow: {
      inspectSession: portal.inspectSession,
      prepareLookup(page, input) {
        preparedConditions.push({ uid: input.propertyUid, propertyType: input.propertyType });
        return portal.prepareLookup(page, input);
      },
    },
  });
  context.after(() => browser.close());
  return { ...local, browser, preparedConditions };
}

test('브라우저 실행·정리, 직접 로그인 대기, 조회 입력과 일치하는 POST JSON 수집', async context => {
  const { browser, requests, setResponse } = await fixture(context, response => writeJson(response, 200, empty));
  const collector = new IrosRegistryCollector(browser);
  assert.equal(await browser.inspectSession(), 'auth_required');
  assert.equal(await browser.waitForLogin(25), 'auth_required');
  assert.deepEqual(await collect(collector, account, 3000), { result: 'auth_required' });
  assert.deepEqual(requests, []);
  const pending = browser.waitForLogin(2500);
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  assert.equal(await pending, 'authenticated');

  const result = await collect(collector, account, 3000);
  assert.equal(result.result, 'ok');
  if (result.result === 'ok') assert.deepEqual(result.cases, []);
  assert.deepEqual(requests, [{ uid: account.propertyUid, owner: account.ownerName, nameRole: 'owner' }]);
  setResponse(response => writeJson(response, 200, pages[0]));
  assert.deepEqual(await collect(collector, account, 3000), { result: 'schema_changed' });
  const supportedFixture = new IrosRegistryCollector(browser, syntheticCaseContract);
  assert.deepEqual(await collect(supportedFixture, account, 3000), { result: 'partial_response' });
  assert.equal(requests.length, 3);
  await browser.close();
  assert.equal(browser.page.isClosed(), true);
});

test('고유번호와 소유자명만 입력하면 로그인 이후 한 번만 검색하고 정상 0건을 반환한다', async context => {
  const { browser, requests, searches } = await fixture(context, response => writeJson(response, 200, empty));
  const conditions = { propertyUid: account.propertyUid.replaceAll('-', ''), ownerName: ' 가상 소유자 ' };
  assert.deepEqual(await lookupIrosOnce(browser, conditions), { result: 'auth_required' });
  assert.equal(searches(), 0);
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  assert.deepEqual(await lookupIrosOnce(browser, conditions), { result: 'ok_empty', count: 0 });
  assert.equal(searches(), 1);
  assert.deepEqual(requests, [{ uid: account.propertyUid, owner: account.ownerName, nameRole: 'owner' }]);
});

test('로그인 표시와 조회 양식이 같은 출처의 다른 프레임에 있어도 선택한 물건만 조회한다', async context => {
  const { browser, requests } = await fixture(context, response => writeJson(response, 200, empty));
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  await browser.page.evaluate(() => new Promise<void>(resolve => {
    const frame = document.createElement('iframe');
    frame.src = '/frame';
    frame.width = '900';
    frame.height = '500';
    frame.onload = () => resolve();
    document.body.append(frame);
  }));
  assert.deepEqual(await lookupIrosOnce(browser, account), { result: 'ok_empty', count: 0 });
  assert.deepEqual(requests, [{ uid: account.propertyUid, owner: account.ownerName, nameRole: 'owner' }]);
});

test('중복된 일치 행은 임의로 선택하지 않고 중단한다', async context => {
  const { browser, requests } = await fixture(context, response => writeJson(response, 200, empty), 2500, 'duplicate');
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  assert.deepEqual(await lookupIrosOnce(browser, account), { result: 'schema_changed' });
  assert.deepEqual(requests, []);
  assert.equal(await browser.page.locator('#name').inputValue(), '');
});

test('팝업의 소유자명이 잘리거나 세션이 만료되면 확인을 누르지 않는다', async context => {
  const { browser, requests } = await fixture(context, response => writeJson(response, 200, empty));
  const login = browser.page.getByRole('button', { name: '로그인 시뮬레이션' });
  await login.click();
  await browser.page.locator('#name').evaluate((el: HTMLInputElement) => { el.maxLength = 1; });
  assert.deepEqual(await lookupIrosOnce(browser, account), { result: 'schema_changed' });
  await browser.page.reload();
  await login.click();
  await browser.page.locator('#name').evaluate(el => el.addEventListener('input', () => {
    document.querySelector('#logout')?.remove();
  }));
  assert.deepEqual(await lookupIrosOnce(browser, account), { result: 'session_expired' });
  assert.deepEqual(requests, []);
});

test('단건 조회는 미확정 사건 값과 원본을 공개하지 않고 페이지 누락을 구분한다', async context => {
  const { browser, requests, setResponse } = await fixture(context, response => writeJson(response, 200, pages[0]));
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  const partial = await lookupIrosOnce(browser, account);
  assert.equal(partial.result, 'partial_response');
  assert.equal(requests.length, 1);
  setResponse(response => writeJson(response, 200, {
    ...pages[0], paginationInfo: { ...pages[0].paginationInfo, totalRecordCount: 1, totalPageCount: 1 },
  }));
  const report = await lookupIrosOnce(browser, account);
  assert.equal(report.result, 'unverified_rows');
  assert.doesNotMatch(JSON.stringify([partial, report]), /가상 소유자|9000-0000|모의 등기소|근저당권/);
  assert.equal(requests.length, 2);
});

test('입력 조건이 불완전하거나 제한 화면이 표시되면 물건 검색도 하지 않는다', async context => {
  const { browser, searches } = await fixture(context, response => writeJson(response, 200, empty));
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  assert.equal(lookupConditions({ ...account, propertyUid: 'text' + account.propertyUid }), null);
  for (const ownerName of ['가*명', '  ', '소유자 미확인']) {
    assert.deepEqual(await lookupIrosOnce(browser, { ...account, ownerName }), { result: 'parse_error' });
  }
  await browser.page.locator('h1').evaluate(el => { el.textContent = '조회 횟수 초과'; });
  assert.deepEqual(await lookupIrosOnce(browser, account), { result: 'rate_limited' });
  assert.equal(searches(), 0);
});

test('고유번호가 정확히 일치하는 결과 행이 없으면 이름 입력이나 최종 조회를 하지 않는다', async context => {
  const { browser, requests } = await fixture(context, response => writeJson(response, 200, empty), 2500, 'missing');
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  assert.deepEqual(await collect(new IrosRegistryCollector(browser), account, 5000), { result: 'schema_changed' });
  assert.equal(await browser.page.getByRole('dialog').isVisible(), false);
  assert.deepEqual(requests, []);
});

test('물건 조회 단계에서 로그인 화면으로 돌아가면 최종 조회 없이 세션 만료로 종료한다', async context => {
  const { browser, requests } = await fixture(context, response => writeJson(response, 200, empty), 2500, 'signed-out');
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  const collector = new IrosRegistryCollector(browser);
  assert.deepEqual(await collect(collector, account, 5000), { result: 'session_expired' });
  assert.equal(await browser.inspectSession(), 'session_expired');
  assert.deepEqual(requests, []);
});

for (const [status, reason] of [[401, 'session_expired'], [403, 'access_denied'], [429, 'rate_limited']] as const) {
  test(`HTTP ${status}을 분류하고 사유가 확인된 브라우저 세션의 후속 조회를 중단한다`, async context => {
    const { browser, requests } = await fixture(context, response => writeJson(response, status, { detail: 'private' }));
    await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
    const collector = new IrosRegistryCollector(browser);
    assert.deepEqual(await collect(collector, account, 3000), { result: reason });
    assert.deepEqual(await collect(collector, account, 3000), { result: reason });
    assert.equal(requests.length, 1);
  });
}

test('HTTP 오류, 예상 밖의 HTML과 훼손된 JSON을 분류하고 대기 시간 초과 시 브라우저를 종료한다', async context => {
  const { browser, setResponse } = await fixture(context, response => writeJson(response, 503, {}), 1200);
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  const collector = new IrosRegistryCollector(browser);
  assert.deepEqual(await collect(collector, account, 3000), { result: 'server_error' });
  setResponse(response => response.writeHead(200, { 'content-type': 'text/html' }).end('<p>Unexpected HTML</p>'));
  assert.deepEqual(await collect(collector, account, 3000), { result: 'schema_changed' });
  setResponse(response => response.writeHead(200, { 'content-type': 'application/json' }).end('{'));
  assert.deepEqual(await collect(collector, account, 3000), { result: 'parse_error' });
  setResponse(() => {});
  assert.deepEqual(await collect(collector, account, 5000), { result: 'timeout' });
  assert.equal(browser.page.isClosed(), true);
});

test('응답 대기 중 브라우저 페이지가 닫히면 네트워크 오류로 처리한다', async context => {
  let lookupStarted: () => void;
  const issued = new Promise<void>(resolve => { lookupStarted = resolve; });
  const { browser } = await fixture(context, () => lookupStarted());
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  const pending = collect(new IrosRegistryCollector(browser), account, 4000);
  await issued;
  await browser.page.close();
  assert.deepEqual(await pending, { result: 'network_error' });
});

test('로컬 브라우저가 PostgreSQL 기준선·사건·알림을 기록하고 불완전 응답에서는 기존 상태를 보존한다', async context => {
  const { browser, setResponse, preparedConditions, requests } = await fixture(context, response => writeJson(response, 200, empty));
  await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click();
  const db = await PGlite.create({ extensions: { pgcrypto } });
  context.after(() => db.close());
  await db.exec(await readFile(new URL('./registry-test-platform.sql', import.meta.url), 'utf8'));
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  await db.query(`
    with member as (insert into auth.users (id) values (gen_random_uuid()) returning id)
    insert into public.watchlists (user_id, target_id) select id, $1 from member
  `, [account.propertyUid]);
  await db.query(`
    insert into public.properties (id, registry_unique_no, location_name, address, building_name, property_type)
    values ('fixture-property', $1, '가상 물건', '가상 주소', '가상 건물', $2)
  `, [account.propertyUid, account.propertyType]);
  await db.exec('select public.registry_collection_sync()');
  const rpc: RegistryRpc = async <T>(name: string, args?: Record<string, unknown>) => {
    assert.equal(name, 'registry_collection_finish');
    const { rows: [row] } = await db.query<{ result: T }>(
      'select public.registry_collection_finish($1,$2,$3,$4) as result',
      [args.p_run, args.p_result, args.p_observed, JSON.stringify(args.p_cases)],
    );
    return row.result;
  };
  const collector = new IrosRegistryCollector(browser, syntheticCaseContract);
  const save = async (minutesAgo: number) => {
    const { rows: [job] } = await db.query<{ run_id: string; property_uid: string; condition_key: string }>(
      "select * from public.registry_collection_claim(now()-$1::int*interval '1 minute', now()+interval '1 hour', 0)",
      [minutesAgo],
    );
    assert.equal(job.property_uid, account.propertyUid);
    const { rows: [property] } = await db.query<{ property_type: string }>(
      'select property_type from public.properties where registry_unique_no = $1', [job.property_uid]);
    return processCollectionClaim(rpc, collector, job, 5000, {
      propertyType: property.property_type, ownerName: account.ownerName,
    });
  };
  assert.equal(await save(60), 'ok');
  assert.deepEqual((await db.query('select result, case_count from public.registry_collection_runs')).rows,
    [{ result: 'ok', case_count: 0 }]);
  assert.deepEqual((await db.query('select * from public.change_events')).rows, []);
  const single = {
    ...pages[0], paginationInfo: { ...pages[0].paginationInfo, totalRecordCount: 1, totalPageCount: 1 },
  };
  setResponse(response => writeJson(response, 200, single));
  assert.equal(await save(45), 'ok');
  assert.deepEqual((await db.query('select * from public.registry_collection_deliver(5)')).rows,
    [{ sent: 1, cancelled: 0, failed: 0 }]);
  const baseline = (await db.query('select last_success_at from public.registry_collection_targets')).rows;
  setResponse(response => writeJson(response, 200, pages[0]));
  assert.equal(await save(30), 'partial_response');
  assert.deepEqual((await db.query('select last_success_at from public.registry_collection_targets')).rows, baseline);
  assert.deepEqual((await db.query('select receipt_no, not_observed_since from public.registry_collected_cases')).rows,
    [{ receipt_no: '1', not_observed_since: null }]);
  assert.deepEqual((await db.query('select registry_event_type from public.change_events')).rows,
    [{ registry_event_type: 'NEW_CASE' }]);
  assert.equal((await db.query('select * from public.notifications where registry_mock')).rows.length, 1);
  assert.deepEqual(preparedConditions, Array(3).fill({ uid: account.propertyUid, propertyType: account.propertyType }));
  assert.deepEqual(requests, Array(3).fill({ uid: account.propertyUid, owner: account.ownerName, nameRole: 'owner' }));
});

test('LIVE 모드는 브라우저 생성 전에 차단되고 Fixture는 외부 주소를 거부한다', async () => {
  await assert.rejects(PlaywrightIrosTransport.launch({ mode: 'live' }), /LIVE.*비활성화/);
  await assert.rejects(PlaywrightIrosTransport.launch({
    mode: 'fixture', startUrl: 'https://example.invalid', flow: {
      inspectSession: async () => 'authenticated', prepareLookup: async () => () => {},
    },
  }), /루프백/);
});
