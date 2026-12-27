import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activityTimestamp, IDLE_TIMEOUT_MS, remainingIdleTime, sessionKey } from '../src/lib/idle-session.ts';

test('idle deadline includes exactly thirty minutes and does not depend on timers running in background', () => {
  const active = 1_900_000_000_000;
  assert.equal(remainingIdleTime(active, active + IDLE_TIMEOUT_MS - 1), 1);
  assert.equal(remainingIdleTime(active, active + IDLE_TIMEOUT_MS), 0);
  assert.equal(remainingIdleTime(active, active + IDLE_TIMEOUT_MS + 60_000), 0);
  assert.equal(remainingIdleTime(active + 20 * 60_000, active + IDLE_TIMEOUT_MS), 20 * 60_000);
});

test('reloaded tabs reuse saved activity and future/storage garbage cannot extend the window', () => {
  const now = 1_900_000_000_000;
  const timestamp = activityTimestamp(String(now - IDLE_TIMEOUT_MS), now);
  assert.ok(timestamp !== null);
  assert.equal(remainingIdleTime(timestamp, now), 0);
  assert.equal(activityTimestamp(String(now + 1_000_000), now), now);
  assert.equal(activityTimestamp(null, now), null);
  assert.equal(activityTimestamp('bad-data', now), null);
});

test('tokens refreshed within one Supabase session retain the same cross-tab key', () => {
  const token = (session_id: string, exp: number) =>
    'header.' + Buffer.from(JSON.stringify({ session_id, exp })).toString('base64url') + '.signature';
  const id = '00000000-0000-0000-0000-000000000001';
  assert.equal(sessionKey(token(id, 1)), sessionKey(token(id, 2)));
  assert.notEqual(sessionKey(token(id, 1)), sessionKey(token('00000000-0000-0000-0000-000000000002', 1)));
  assert.equal(sessionKey('invalid.token'), null);
});
