import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { IROS_LIVE_ENABLED, PlaywrightIrosTransport } from '../src/lib/monitor/providers/iros-browser-transport.ts';
import { lookupConditions, lookupIrosOnce } from '../src/lib/monitor/providers/iros-once.ts';

async function readConditions() {
  if (!process.stdin.isTTY) {
    process.stdin.setEncoding('utf8');
    let source = '';
    for await (const chunk of process.stdin) {
      source += chunk;
      if (source.length > 2048) return null;
    }
    try { return lookupConditions(JSON.parse(source.replace(/^\uFEFF/, ''))); } catch { return null; }
  }
  // Avoid shell history, echo, command line arguments and persistent files.
  const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const terminal = createInterface({ input: process.stdin, output: silent, terminal: true });
  const cancel = new AbortController();
  terminal.on('SIGINT', () => cancel.abort());
  try {
    console.error('부동산 고유번호를 입력하고 Enter를 누르세요. 입력 내용은 표시되지 않습니다.');
    const propertyUid = await terminal.question('', { signal: cancel.signal });
    console.error('소유자명을 입력하고 Enter를 누르세요. 입력 내용은 표시되지 않습니다.');
    const ownerName = await terminal.question('', { signal: cancel.signal });
    return lookupConditions({ propertyUid, ownerName });
  } finally {
    terminal.close();
    silent.end();
  }
}

export async function runAuto(mode: 'auto-local' | 'auto-once') {
  const local = mode === 'auto-local';
  const report = (result: string, detail: object = {}) => {
    console.log(JSON.stringify({ mode, ...detail, result }));
    if (result !== 'ok_empty' && result !== 'ok') process.exitCode = 2;
  };
  if (!local && !IROS_LIVE_ENABLED) return report('live_disabled');
  if (local) console.error('로컬 화면 동작 시험입니다. 가상 번호와 가상 이름만 사용하세요. 응답은 고정된 예시 0건입니다.');
  const input = await readConditions();
  if (!input) return report('parse_error');

  let browser: PlaywrightIrosTransport | undefined;
  let closeLocal: (() => void) | undefined;
  const cancel = new AbortController();
  const stop = () => { cancel.abort(); void browser?.close().catch(() => {}); };
  process.once('SIGINT', stop);
  try {
    if (local) {
      const { startIrosFixture, writeJson } = await import('../test/fixtures/iros/browser.ts');
      const { readIrosFixtures } = await import('../test/fixtures/iros/support.ts');
      const { empty } = await readIrosFixtures();
      const server = await startIrosFixture(response => writeJson(response, 200, empty));
      closeLocal = server.close;
      browser = await PlaywrightIrosTransport.launch({
        mode: 'fixture', startUrl: server.startUrl, headless: !process.stdin.isTTY,
      });
      await browser.page.getByRole('button', { name: '로그인 시뮬레이션' }).click({ timeout: 3000 });
    } else {
      console.error('열린 Chrome에서 5분 안에 직접 로그인하세요. 로그인 표시가 확인되면 한 건만 조회합니다.');
      browser = await PlaywrightIrosTransport.launch({ mode: 'live' });
    }
    const session = await browser.waitForLogin(300_000, cancel.signal);
    if (session !== 'authenticated' || cancel.signal.aborted) return report(cancel.signal.aborted ? 'cancelled' : session);
    const summary = await lookupIrosOnce(browser, input);
    report(summary.result, summary);
  } finally {
    process.removeListener('SIGINT', stop);
    try { await browser?.close(); } finally { closeLocal?.(); }
  }
}
