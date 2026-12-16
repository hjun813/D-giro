import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { IROS_ORIGIN, PlaywrightIrosTransport } from '../src/lib/monitor/providers/iros-browser-transport.ts';
import type { IrosPageReply } from '../src/lib/monitor/providers/iros-provider.ts';
import { parseIrosPage } from '../src/lib/monitor/providers/iros-response.ts';
import { inspectIrosSchema } from '../src/lib/monitor/providers/iros-schema.ts';

function printSummary(reply: IrosPageReply, inspect = false) {
  if (reply.kind === 'failure') {
    console.log(JSON.stringify({ mode: 'manual', result: reply.reason }));
    if (reply.reason === 'auth_required' || reply.reason === 'session_expired') {
      console.error('브라우저에서 직접 로그인한 후 새 수동 검증을 시작하세요.');
    }
    process.exitCode = 2;
    return;
  }
  if (inspect) {
    const report = inspectIrosSchema(reply.body);
    console.log(JSON.stringify({ mode: 'schema', ...report }, null, 2));
    if (report.result === 'unverified_rows') {
      console.log('첫 페이지의 구조만 확인했습니다. 사건 매핑과 전체 조회는 미검증 상태입니다. 공유 전 필드명에 개인정보가 없는지 확인하세요.');
    } else if (report.result !== 'ok_empty') {
      process.exitCode = 2;
    }
    return;
  }
  const parsed = parseIrosPage(reply.body, 1);
  const result = parsed.kind === 'empty' ? 'ok_empty'
    : parsed.kind === 'failure' ? parsed.reason : 'schema_changed';
  console.log(JSON.stringify({ mode: 'manual', result }));
  if (result !== 'ok_empty') process.exitCode = 2;
}

async function run() {
  const [command, path, extra] = process.argv.slice(2);
  const inspect = command === 'manual-schema' || command === 'manual-schema-json';
  if (extra !== undefined) throw new Error('Unexpected arguments');
  if (command === 'auto-local' || command === 'auto-once') {
    if (path !== undefined) throw new Error('Unexpected arguments');
    const { runAuto } = await import('./iros-auto.ts');
    return runAuto(command);
  }
  if ((command === 'manual-json' || command === 'manual-schema-json') && path) {
    const source = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
    let body: unknown;
    try {
      body = JSON.parse(source);
    } catch {
      printSummary({ kind: 'failure', reason: 'parse_error' });
      return;
    }
    printSummary({ kind: 'json', body }, inspect);
    return;
  }
  if (command === 'live') {
    console.error('LIVE 수집은 승인된 화면 흐름이 등록될 때까지 비활성화되어 있습니다.');
    process.exitCode = 2;
    return;
  }
  if (!['manual-browser', 'manual-schema'].includes(command) || path !== undefined || !process.stdin.isTTY) {
    throw new Error('Interactive terminal required');
  }

  const transport = await PlaywrightIrosTransport.launch({ mode: 'manual' });
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  input.on('SIGINT', cancel);
  process.once('SIGINT', cancel);
  transport.page.once('close', cancel);
  transport.page.once('crash', cancel);
  try {
    await input.question(
      inspect
        ? `Chrome에서 ${IROS_ORIGIN}에 직접 로그인하고 부동산 등기신청사건 처리현황 → 고유번호에서 권한 있는 물건을 선택하세요. 소유자명 입력 후 최종 확인을 누르기 전에 이 창에서 Enter를 누르세요. `
        : `Chrome 주소창에서 ${IROS_ORIGIN}에 접속해 직접 로그인한 후 부동산 등기신청사건 처리현황 메뉴를 열고 Enter를 누르세요. `,
      { signal: controller.signal },
    );
    if (!transport.confirmManualLogin()) {
      printSummary({ kind: 'failure', reason: 'auth_required' });
      return;
    }
    printSummary(await transport.observeManualLookup(() => {
      console.log(inspect
        ? '이제 Chrome의 등기신청인 조회 창에서 확인을 한 번 누르세요. 2분 동안 응답 한 건을 기다립니다.'
        : '지금 브라우저에서 권한이 있는 부동산을 한 번 직접 조회하세요. 결과는 분류만 출력합니다.');
    }, controller.signal), inspect);
  } finally {
    process.removeListener('SIGINT', cancel);
    transport.page.off('close', cancel);
    transport.page.off('crash', cancel);
    input.close();
    await transport.close();
  }
}

run().catch(() => {
  console.error('검증을 완료하지 못했습니다. 명령 인자, JSON 파일, Chrome 설치 및 대화형 터미널을 확인하세요.');
  process.exitCode = 1;
});
