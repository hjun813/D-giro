import { createServer, type ServerResponse } from 'node:http';
import { IROS_LOOKUP_PATH } from '../../../src/lib/monitor/providers/iros-browser-transport.ts';

const fixturePage = `<!doctype html><meta charset="utf-8">
  <h1>로컬 테스트 전용</h1>
  <a id="logout" hidden>로그아웃</a>
  <button id="login">로그인 시뮬레이션</button>
  <button id="services">등기지원 서비스</button>
  <a id="open" href="#status" hidden>부동산 등기신청사건 처리현황</a>
  <main hidden>
  <h2>부동산등기 신청사건 처리현황</h2>
  <a href="#unique-number" id="tab">고유번호</a>
  <section id="unique-number" aria-label="고유번호 조회 입력" hidden>
    <label for="uid">부동산고유번호</label>
    <input id="uid" placeholder="부동산고유번호 입력 예)0000-0000-000000">
    <a id="lookup" href="#property-results">조회</a>
  </section>
  <table aria-label="부동산 소재지번 선택" id="property-results" hidden>
    <tbody></tbody>
  </table>
  <dialog aria-labelledby="lookup-dialog-label">
    <h2 id="lookup-dialog-label">등기신청인 조회</h2>
    <label><input type="radio" name="name-role" value="applicant" checked>등기신청인</label>
    <label><input type="radio" name="name-role" value="owner">소유자</label>
    <input id="name" aria-label="성명">
    <button id="confirm">확인</button>
  </dialog>
  </main>
  <script>
    const uid = document.querySelector('#uid');
    const results = document.querySelector('#property-results');
    const dialog = document.querySelector('dialog');
    let selected;
    const post = data => fetch('${IROS_LOOKUP_PATH}', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data)
    });
    const login = document.querySelector('#login');
    const logout = document.querySelector('#logout');
    login.onclick = () => { login.hidden = true; logout.hidden = false; };
    const menu = document.querySelector('#open');
    document.querySelector('#services').onclick = () => { menu.hidden = false; };
    menu.onclick = () => {
      menu.hidden = true;
      document.querySelector('main').hidden = false;
    };
    document.querySelector('#tab').onclick = event => {
      event.preventDefault();
      document.querySelector('#unique-number').hidden = false;
    };
    document.querySelector('#lookup').onclick = async event => {
      event.preventDefault();
      results.hidden = true;
      const tbody = results.tBodies[0];
      tbody.replaceChildren();
      // Even a matching preliminary POST must never be consumed as the final reply.
      const preliminary = await post({ fixtureStage: 'property', uid: uid.value });
      const { choices, signedOut } = await preliminary.json();
      if (signedOut) {
        logout.hidden = true; login.hidden = false;
        return;
      }
      for (const number of choices) {
        const row = tbody.insertRow();
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'property';
        radio.setAttribute('aria-label', '선택');
        row.insertCell().append(radio);
        row.insertCell().textContent = number;
        radio.onchange = () => {
          selected = number;
          dialog.querySelector('[value="applicant"]').checked = true;
          dialog.querySelector('#name').value = '';
          dialog.showModal();
        };
      }
      results.hidden = false;
    };
    document.querySelector('#confirm').onclick = async () => {
      const ownerName = dialog.querySelector('#name').value;
      const nameRole = dialog.querySelector('[name="name-role"]:checked').value;
      dialog.close();
      await fetch('/decoy', { method: 'POST' });
      await fetch('${IROS_LOOKUP_PATH}');
      await post({ uid: selected, owner: ownerName, nameRole });
    };
  </script>`;

export async function startIrosFixture(initialResponse: (response: ServerResponse) => void,
  propertyResult: 'matching' | 'missing' | 'signed-out' | 'duplicate' = 'matching') {
  let respond = initialResponse;
  const requests: unknown[] = [];
  let searches = 0;
  const server = createServer(async (request, response) => {
    if (request.url === '/' || request.url === '/frame') {
      const html = request.url === '/frame' ? fixturePage.replace('<main hidden>', '<main>') : fixturePage;
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
    } else if (request.url === IROS_LOOKUP_PATH && request.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      let requestBody;
      try {
        requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        response.writeHead(400).end();
        return;
      }
      if (!requestBody || typeof requestBody !== 'object') {
        response.writeHead(400).end();
        return;
      }
      if (requestBody.fixtureStage === 'property') {
        searches++;
        const choices = [requestBody.uid + '0'];
        if (propertyResult === 'matching') choices.push(requestBody.uid);
        if (propertyResult === 'duplicate') choices.push(requestBody.uid, requestBody.uid);
        writeJson(response, 200, { choices, signedOut: propertyResult === 'signed-out' });
        return;
      }
      requests.push(requestBody);
      respond(response);
    } else {
      writeJson(response, 200, {});
    }
  });
  await new Promise<void>((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Local fixture failed');
  return {
    startUrl: `http://127.0.0.1:${address.port}/`,
    requests, searches: () => searches,
    setResponse: (next: typeof respond) => { respond = next; },
    close: () => { server.closeAllConnections(); server.close(); },
  };
}

export function writeJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
}
