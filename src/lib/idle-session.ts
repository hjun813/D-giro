export const IDLE_TIMEOUT_MS = 30 * 60_000;
export const IDLE_REDIRECT = '/login?reason=idle';
export const IDLE_STORAGE_PREFIX = 'dgiro-idle-v1:';

export function sessionKey(accessToken: string): string | null {
  try {
    const [, payload] = accessToken.split('.');
    const { session_id: id } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? IDLE_STORAGE_PREFIX + id : null;
  } catch {
    return null;
  }
}

export function activityTimestamp(raw: string | null, now: number): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? Math.min(now, value) : null;
}

export function remainingIdleTime(lastActiveAt: number, now: number): number {
  return Math.max(0, IDLE_TIMEOUT_MS - Math.max(0, now - lastActiveAt));
}
