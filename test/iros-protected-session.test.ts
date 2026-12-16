import assert from 'node:assert/strict';
import { mkdtemp, chmod, symlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadProtectedIrosSessionState } from '../src/lib/monitor/providers/iros-session-state.ts';
import { IROS_ORIGIN, PlaywrightIrosTransport } from '../src/lib/monitor/providers/iros-browser-transport.ts';

test('legacy LIVE is off; authorized entry requires independent approval before state or network', async () => {
  await assert.rejects(PlaywrightIrosTransport.launch({ mode: 'live' }), /LIVE.*비활성화/);
  const approval = { origin: IROS_ORIGIN, expiresAt: '2100-01-01T00:00:00Z', approvedByOperator: true, approvalReference: 'internal fixture approval' } as const;
  const storageStatePath = '/nonexistent-placeholder-file';
  for (const authorization of [
    { ...approval, approvalReference: ' ' },
    { ...approval, expiresAt: '2000-01-01T00:00:00Z' },
    { ...approval, origin: 'https://other.invalid' },
  ]) {
    await assert.rejects(PlaywrightIrosTransport.launchAuthorizedSession({ storageStatePath, authorization }), /허용 범위/);
  }
  await assert.rejects(PlaywrightIrosTransport.launchAuthorizedSession({
    storageStatePath, authorization: approval,
  }), /세션 파일/);
});

test('session file requires private owned regular file and scoped secure cookies', { skip: process.platform === 'win32' }, async ctx => {
  const directory = await mkdtemp(join(tmpdir(), 'registry-session-test-'));
  ctx.after(() => rm(directory, { force: true, recursive: true }));
  const path = join(directory, 'state.json');
  const link = join(directory, 'link.json');
  const cookie = {
    name: 'fixture', value: 'fixture-not-a-real-cookie', domain: '.iros.go.kr',
    path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax',
  };
  const fixture = { cookies: [cookie], origins: [] };
  await writeFile(path, JSON.stringify(fixture), { mode: 0o600 });
  assert.deepEqual(await loadProtectedIrosSessionState(path, IROS_ORIGIN), fixture);
  await chmod(path, 0o640);
  await assert.rejects(loadProtectedIrosSessionState(path, IROS_ORIGIN), /세션 파일/);
  await chmod(path, 0o600);
  await symlink(path, link);
  await assert.rejects(loadProtectedIrosSessionState(link, IROS_ORIGIN), /세션 파일/);
  await writeFile(path, JSON.stringify({ cookies: [{ ...cookie, domain: 'other.invalid' }], origins: [] }));
  await assert.rejects(loadProtectedIrosSessionState(path, IROS_ORIGIN), /세션 파일/);
  await writeFile(path, JSON.stringify({ cookies: [cookie], origins: [{ origin: 'https://other.invalid' }] }));
  await assert.rejects(loadProtectedIrosSessionState(path, IROS_ORIGIN), /세션 파일/);
});
