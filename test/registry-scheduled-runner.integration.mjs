import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const weekday = '2026-12-16 3 1830';

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(),'registry-runner-test-'));
  t.after(() => rm(home,{recursive:true,force:true}));
  const scripts=join(home,'scripts');
  const state=join(home,'state');
  const bin=join(home,'bin');
  const log=join(home,'calls');
  const shell=join(scripts,'registry-scheduled-runner.sh');
  await Promise.all([mkdir(scripts),mkdir(state,{mode:0o700}),mkdir(bin)]);
  await copyFile(new URL('../scripts/registry-scheduled-runner.sh',import.meta.url),shell);
  const clock=join(bin,'date');
  await writeFile(clock, "#!/bin/sh\n[ \"$TZ\" = Asia/Seoul ] || exit 4\nprintf '%s\\n' \"$FIXTURE_CLOCK\"\n");
  await chmod(clock,0o700);
  const logger = [
    "import { appendFile, writeFile } from 'node:fs/promises';",
    "import { setTimeout as sleep } from 'node:timers/promises';",
    "const mode = process.argv[2];",
    "await appendFile(process.env.FIXTURE_CALL_LOG, mode + '\\n');",
    "if (mode === 'tick' && process.env.FIXTURE_TICK_DELAY) {",
    "  await writeFile(process.env.FIXTURE_CALL_LOG + '.tick-started','');",
    "  await sleep(Number(process.env.FIXTURE_TICK_DELAY));",
    "}",
    "if (process.env.FIXTURE_FAIL === mode) process.exitCode = 9;",
  ].join('\n');
  await writeFile(join(scripts,'registry-iros-authorized.ts'),logger);
  const env={...process.env,PATH:bin+':'+process.env.PATH,
    REGISTRY_IROS_RUN_MODE:'preflight', REGISTRY_IROS_RUN_STATE_DIR:state, REGISTRY_IROS_RUN_TIMEOUT_SECONDS:'30',
    FIXTURE_CALL_LOG:log,FIXTURE_CLOCK:weekday,REGISTRY_COLLECTION_HOLIDAYS:''};
  async function run(overrides = {}, args = []) {
    try {
      const r=await exec('/bin/bash',[shell,...args],{env:{...env,...overrides},timeout:8000});
      return {code:0,...r};
    } catch(e) {
      if(typeof e.code!=='number') throw e;
      return {code:e.code,stdout:e.stdout,stderr:e.stderr};
    }
  }
  const calls=async()=> (await readFile(log,'utf8').catch(e=>e.code==='ENOENT'?'':Promise.reject(e))).trim().split('\n').filter(Boolean);
  const marker=(date='2026-12-16')=>readFile(join(state,date+'.attempt'),'utf8');
  return {run,calls,marker,log,state};
}

test('preflight is the default and accepts no shell arguments or unknown modes',async t=>{
  const f=await setup(t);
  assert.equal((await f.run({REGISTRY_IROS_RUN_MODE:'',REGISTRY_IROS_RUN_STATE_DIR:'',FIXTURE_CLOCK:'invalid'})).code,0);
  assert.deepEqual(await f.calls(),['preflight']);
  assert.equal((await f.run({REGISTRY_IROS_RUN_MODE:'auto-once'})).code,64);
  assert.equal((await f.run({},['credential-placeholder'])).code,64);
  await assert.rejects(f.marker(),{code:'ENOENT'});
});

test('tick uses KST weekday window and fails closed for holidays or insecure state',async t=>{
  const f=await setup(t);
  const outside = time => f.run({REGISTRY_IROS_RUN_MODE:'tick',FIXTURE_CLOCK:time});
  for(const clock of ['2026-12-16 3 1829','2026-12-16 3 1845','2026-12-19 6 1830','2026-12-20 7 1830']) {
    assert.match((await outside(clock)).stdout,/outside_weekday_kst_window/);
  }
  assert.match((await f.run({REGISTRY_IROS_RUN_MODE:'tick',REGISTRY_COLLECTION_HOLIDAYS:'2026-12-16'})).stdout,/holiday_skipped/);
  assert.equal((await f.run({REGISTRY_IROS_RUN_MODE:'tick',REGISTRY_IROS_RUN_STATE_DIR:''})).code,78);
  await chmod(f.state,0o755);
  assert.equal((await f.run({REGISTRY_IROS_RUN_MODE:'tick'})).code,78);
  assert.deepEqual(await f.calls(),[]);
});

test('failed preflight does not execute tick; one allowed attempt is persisted even on failure',async t=>{
  const f=await setup(t);
  const mode={REGISTRY_IROS_RUN_MODE:'tick'};
  const denied=await f.run({...mode,FIXTURE_FAIL:'preflight'});
  assert.equal(denied.code,78);
  assert.match(denied.stderr,/pilot_preflight_failed/);
  await assert.rejects(f.marker(),{code:'ENOENT'});
  assert.deepEqual(await f.calls(),['preflight']);
  assert.equal((await f.run({...mode,FIXTURE_FAIL:'tick'})).code,9);
  assert.equal((await f.marker()).trim(),'failed');
  assert.match((await f.run(mode)).stdout,/already_attempted_today/);
  assert.deepEqual(await f.calls(),['preflight','preflight','tick']);
  assert.equal((await f.run({...mode,FIXTURE_CLOCK:'2026-12-17 4 1830'})).code,0);
  assert.equal((await f.marker('2026-12-17')).trim(),'ok');
});

test('overlapping same-date scheduler deliveries invoke the CLI tick exactly once',async t=>{
  const f=await setup(t);
  const mode={REGISTRY_IROS_RUN_MODE:'tick'};
  const first=f.run({...mode,FIXTURE_TICK_DELAY:'1000'});
  for(let i=0;i<75;i++) {
    if(await access(f.log+'.tick-started').then(()=>true,()=>false)) break;
    if(i===74) throw Error('fixture tick not reached');
    await delay(20);
  }
  const second=await f.run(mode);
  assert.equal(second.code,0);
  assert.match(second.stdout,/another_attempt_in_progress/);
  assert.equal((await first).code,0);
  assert.deepEqual(await f.calls(),['preflight','tick']);
  assert.equal((await f.marker()).trim(),'ok');
});
