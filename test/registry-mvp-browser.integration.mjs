import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Against a loopback Next preview with no real Supabase configuration. The
// browser intercepts only same-origin app API requests and uses fake records.
const base = new URL(process.env.REGISTRY_BROWSER_TEST_URL || 'http://127.0.0.1:4178');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname) && base.protocol === 'http:');
const browser = await chromium.launch({ executablePath: process.env.REGISTRY_BROWSER_BIN, headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext();
try {
  const actor = { id: '00000000-0000-0000-0000-000000000001', email: 'fixture@example.invalid' };
  const uid = n => '9000-0000-' + String(n).padStart(6, '0');
  const docId = '00000000-0000-0000-0000-000000000123';
  const pid = 'iros:' + uid(1);
  const timestamp = '2026-12-16T09:35:00Z';
  const prop = { id: pid, registry_unique_no: uid(1), address: '서울 모의로 1', building_name: '모의아파트', unit_name: '101호' };
  const doc = { id: docId, property_id: pid, issued_at: timestamp, has_pdf: false, uploaded_by_me: false };
  let items = [];
  let balance = 3000;
  let alertOn = false;
  let summaryCalls = 0;
  let recordedBatch = null;
  await context.addCookies([{ name: 'deunggiro_entered', value: '1', url: base.origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  await page.addInitScript(id => { localStorage.setItem('deunggiro-tutorial-seen:' + id, '1'); }, actor.id);
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()); const method = route.request().method();
    if (url.origin !== base.origin) return route.abort();
    const reply = data => route.fulfill({ json: data });
    const add = (value, n) => ({
      targetId: 'iros:' + value.replace(/^iros:/, ''), memo: '모의 물건 ' + n, notifyChannel: 'in_app',
      createdAt: timestamp, alertPlan: n === 1 ? 'free' : 'paid', alertPaidUntil: n === 1 ? null : '2099-01-01T00:00:00Z',
    });
    if (url.pathname === '/api/session') return reply({ configured: true, user: actor });
    if (url.pathname === '/api/documents') return reply({ configured: true, documents: [doc], properties: [prop] });
    if (url.pathname === '/api/points') return reply({ configured: true, balance, dailyViewsUsed: summaryCalls, ledger: [] });
    if (url.pathname.endsWith('/summary')) {
      assert.equal(method, 'POST'); summaryCalls++;
      return reply({ outcome: 'ok', issuedAt: timestamp, mortgageAmount: 50000000, pointsCharged: 0, dailyViewsUsed: summaryCalls, dailyFreeViews: 10 });
    }
    if (url.pathname === '/api/watchlist' && method === 'PUT') {
      const body = route.request().postDataJSON();
      assert.equal(body.targetId, pid);
      items = [add(uid(1), 1)]; alertOn = true;
      return reply({ items, pointsCharged: 0 });
    }
    if (url.pathname === '/api/watchlist' && method === 'POST') {
      const actual = route.request().postDataJSON().items;
      recordedBatch = actual;
      assert.equal(actual.length, 99);
      items = [...items, ...actual.map((x,i) => add(x.targetId, i + 2))];
      balance -= 2970;
      return reply({ configured: true, added: 99, pointsCharged: 2970, items });
    }
    if (url.pathname === '/api/watchlist') return reply({ configured: true, items });
    if (url.pathname === '/api/monitor/notifications') return reply({
      userId: actor.id, monitorStates: [], nextCursor: null,
      notifications: alertOn ? [{ id: '00000000-0000-0000-0000-000000000333', propertyId: uid(1), kind:'received',
        eventType: 'NEW_CASE', purposeCode:'mortgage_registration', createdAt: timestamp, observedAt:timestamp, read:false }] : [],
    });
    return route.fulfill({ status: 404, json: { fixtureUnexpected: url.pathname } });
  });
  await page.goto(base.origin);
  await page.getByText('모의아파트', { exact: false }).first().click();
  await page.getByRole('button', { name: '등기 요약 열람', exact: true }).click();
  await page.getByRole('region', { name: '열람한 등기 요약' }).getByText('50,000,000원').waitFor({ timeout: 8000 });
  assert.equal(summaryCalls, 1);
  assert.equal(await page.getByRole('link', { name: /원문 PDF/ }).count(), 0);
  const addHome = page.getByRole('button', { name: /변동 알림 켜기/ }).filter({ visible: true }).first();
  await addHome.click();
  await page.getByText(/관심 물건으로 등록했어요/).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', {name:'주요 메뉴'}).getByRole('button', {name: /^알림/}).click();
  await page.getByText(/근저당권 설정.*새 등기신청 사건/).waitFor();
  await page.getByRole('button', { name: '해당 물건 확인' }).click();
  await page.getByRole('dialog').getByText(/모의아파트/).first().waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /내 관리 물건/ }).first().click();
  await page.getByRole('button', { name: /고유번호 일괄 등록/ }).first().click();
  await page.getByRole('textbox', { name:'일괄 등록할 부동산 고유번호와 메모' })
    .fill(Array.from({length:100}, (_,i)=> uid(i+1) + ', 모의 물건 ' + (i+1)).join('\n'));
  await page.getByText(/예상 차감: 2,970P/).waitFor();
  await page.getByRole('button', { name:'일괄 등록하기', exact:true }).click();
  await page.getByText(/99건을 새로 등록했어요/).waitFor();
  assert.equal(recordedBatch.length, 99);
  assert.equal(items.length, 100);
  assert.equal(balance, 30);
  console.log('Browser PASS: member opens permitted summary, saves free home, follows the alert, and imports 99 new of 100 at 2,970P.');
} finally {
  await context.close();
  await browser.close();
}
