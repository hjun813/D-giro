import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { chromium } from 'playwright';
import { approvedIrosOrigin, parseApprovedIrosPlan, parseApprovedIrosProbe, readPrivateIrosPlan } from '../src/lib/monitor/authorized-iros-pilot.ts';
import { createIrosPortalFlow } from '../src/lib/monitor/providers/iros-portal.ts';

async function main() {
  const config = process.env.REGISTRY_IROS_PILOT_CONFIG;
  const destination = process.env.REGISTRY_IROS_SESSION_FILE;
  if (!config || !destination || !isAbsolute(destination) || typeof process.getuid !== 'function' ||
      !constants.O_NOFOLLOW || !process.stdin.isTTY || !process.stdout.isTTY) throw Error('setup_invalid');
  const plan = await readPrivateIrosPlan(config);
  if (!parseApprovedIrosProbe(plan) && !parseApprovedIrosPlan(plan)) throw Error('approval_invalid');
  const directory = await lstat(dirname(destination));
  if (!directory.isDirectory() || directory.uid !== process.getuid() || directory.mode & 0o077) throw Error('destination_invalid');
  // This fresh browser is for manual sign-in only. The script never types credentials,
  // never solves a challenge and never clicks a lookup button.
  const browser = await chromium.launch({ channel:'chrome', headless:false, timeout:15_000 });
  const io = createInterface({input:process.stdin,output:process.stdout});
  try {
    const context=await browser.newContext({acceptDownloads:false});
    const page=await context.newPage();
    await page.goto(approvedIrosOrigin,{waitUntil:'domcontentloaded',timeout:30_000});
    const confirmed=await io.question('브라우저에서 직접 로그인한 뒤, 이 승인된 계정의 세션을 로컬 비공개 파일에 저장하려면 SAVE를 입력하세요: ');
    if (confirmed.trim()!=='SAVE' || await createIrosPortalFlow(approvedIrosOrigin).inspectSession(page)!=='authenticated') {
      throw Error('manual_auth_not_confirmed');
    }
    if (!parseApprovedIrosProbe(plan) && !parseApprovedIrosPlan(plan)) throw Error('approval_expired');
    const state=await context.storageState();
    const cookies=state.cookies.filter(cookie=>cookie.secure &&
      ['www.iros.go.kr','iros.go.kr'].includes(cookie.domain.replace(/^\./,'')));
    const origins=state.origins.filter(entry=>entry.origin===approvedIrosOrigin);
    const payload=JSON.stringify({cookies,origins});
    if (!cookies.length || Buffer.byteLength(payload)>=1_000_000) throw Error('session_not_exportable');
    const fd=await open(destination,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try { await fd.writeFile(payload,'utf8'); } finally { await fd.close(); }
    console.log('approved_session_saved');
  } finally {
    io.close();
    await browser.close();
  }
}
main().catch(()=>{console.error('session_setup_stopped_without_lookup');process.exitCode=2;});
