'use client';

import { useEffect, useState } from 'react';
import { activityTimestamp, IDLE_REDIRECT, remainingIdleTime, sessionKey } from '@/lib/idle-session';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export default function IdleSessionGuard({ children, initialAuth }: { children: React.ReactNode; initialAuth: boolean }) {
  const [locked, setLocked] = useState(false);
  const [ready, setReady] = useState(!initialAuth);
  const [loadingTimedOut, setLoadingTimedOut] = useState(false);

  useEffect(() => {
    const client = getSupabaseBrowserClient();
    if (!client) { setReady(true); return; }
    let key: string | null = null;
    let lastActiveAt = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let terminating = false;
    let idleLock = false;
    const initializationTimeout = setTimeout(() => setLoadingTimedOut(true), 10_000);
    let disposed = false;

    function readStored(id: string, now: number) {
      try { return activityTimestamp(window.localStorage.getItem(id), now); }
      catch { return null; }
    }

    function store(id: string, time: number) {
      try { window.localStorage.setItem(id, String(time)); } catch { /* memory fallback */ }
    }

    async function expire() {
      if (terminating || !key) return;
      const expiredKey = key;
      terminating = true;
      idleLock = true;
      setLocked(true);
      try {
        const { data, error: sessionError } = await client!.auth.getSession();
        if (sessionError) throw sessionError;
        if (disposed) return;
        if (data.session && sessionKey(data.session.access_token) !== expiredKey) {
          idleLock = false;
          setLocked(false);
          return;
        }
        if (data.session) {
          const { error } = await client!.auth.signOut({ scope: 'local' });
          if (error) throw error;
        }
        if (!disposed) window.location.replace(IDLE_REDIRECT);
      } catch {
        // Keep the view covered; retry when connectivity returns.
      } finally { terminating = false; }
    }

    function check() {
      clearTimeout(timeout);
      if (!key || terminating || disposed) return;
      const now = Date.now();
      const stored = readStored(key, now);
      if (stored !== null) lastActiveAt = Math.max(lastActiveAt, stored);
      lastActiveAt = Math.min(lastActiveAt, now);
      const remaining = remainingIdleTime(lastActiveAt, now);
      if (remaining === 0) void expire();
      else timeout = setTimeout(check, remaining);
    }

    function setSession(token: string | undefined) {
      if (disposed) return;
      const next = token ? sessionKey(token) : null;
      if (key === next) { setReady(true); return; }
      clearTimeout(timeout);
      const previouslyTracked = key !== null;
      key = next;
      if (!key) {
        if (previouslyTracked) {
          setLocked(true);
          window.location.replace(idleLock ? IDLE_REDIRECT : '/login');
        }
        setReady(true);
        return;
      }
      idleLock = false;
      setLocked(false);
      const now = Date.now();
      lastActiveAt = readStored(key, now) ?? now;
      store(key, lastActiveAt);
      check();
      setReady(true);
    }

    function record(event: Event) {
      if (!key || terminating || document.visibilityState !== 'visible' || !event.isTrusted) return;
      // Returning after the deadline cannot revive the session.
      check();
      if (terminating) {
        if (event.cancelable) event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      lastActiveAt = Date.now();
      store(key, lastActiveAt);
      check();
    }

    function crossTab(event: StorageEvent) {
      if (event.key === key) check();
    }

    // Keep Auth callbacks synchronous; Supabase's client lock surrounds the listener.
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      window.setTimeout(() => setSession(session?.access_token), 0);
    });

    ACTIVITY_EVENTS.forEach(event => window.addEventListener(event, record, { capture: true }));
    window.addEventListener('storage', crossTab);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      disposed = true;
      clearTimeout(initializationTimeout);
      subscription.unsubscribe();
      clearTimeout(timeout);
      ACTIVITY_EVENTS.forEach(event => window.removeEventListener(event, record, true));
      window.removeEventListener('storage', crossTab);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  return (
    <>
      {ready && !locked ? children : null}
      {!ready && !locked && (
        <div role="status" style={{ minHeight: '100svh', display: 'grid', placeItems: 'center' }}>
          {loadingTimedOut ? <p>세션 확인이 늦어지고 있어요. 연결 상태를 확인한 뒤 <button type="button" onClick={() => window.location.reload()}>다시 확인</button>해 주세요.</p> : '세션을 확인하고 있어요…'}
        </div>
      )}
      {locked && (
        <div role="alert" style={{ position: 'fixed', inset: 0, zIndex: 2147483647, background: '#fff', color: '#111', display: 'grid', placeItems: 'center' }}>
          <div><p>오랫동안 사용하지 않아 세션을 잠갔어요.</p><p>자동 로그아웃을 완료하려면 인터넷 연결을 확인해 주세요.</p></div>
        </div>
      )}
    </>
  );
}