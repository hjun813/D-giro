import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { encodeInboxCursor, parseInboxCursor, type RegistryInboxEventType } from '@/lib/monitor/inbox';

const PAGE_SIZE = 100;
type InboxRow = {
  id: string; property_id: string; kind: string; read: boolean; created_at: string;
  event_type: RegistryInboxEventType; purpose_code: string | null; observed_at: string | null;
};

export async function GET(request: Request) {
  const cursorParam = new URL(request.url).searchParams.get('before');
  const cursor = cursorParam === null ? null : parseInboxCursor(cursorParam);
  if (cursorParam !== null && !cursor) {
    return NextResponse.json({ message: '알림 목록 위치가 올바르지 않습니다.' }, { status: 400 });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { configured: false, notifications: [], monitorStates: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { configured: true, notifications: [], monitorStates: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const [{ data: notifRows, error: notificationError }, { data: stateRows, error: stateError }] = await Promise.all([
    supabase.rpc('registry_member_inbox', {
      p_before_at: cursor?.createdAt ?? null, p_before_id: cursor?.id ?? null, p_limit: PAGE_SIZE + 1,
    }),
    cursor ? Promise.resolve({ data: [], error: null }) : supabase.rpc('monitor_my_watch_status'),
  ]);
  if (notificationError || stateError || !Array.isArray(notifRows)) {
    return NextResponse.json({ message: '변동 확인 내역을 불러오지 못했습니다.' }, { status: 503 });
  }

  const notifications = (notifRows as InboxRow[]).slice(0, PAGE_SIZE).map(row => ({
    id: row.id,
    propertyId: row.property_id,
    kind: row.kind === 'completed' ? 'completed' : 'received',
    eventType: row.event_type,
    purposeCode: row.purpose_code,
    observedAt: row.observed_at,
    read: Boolean(row.read),
    createdAt: row.created_at,
  }));
  const last = notifications.at(-1);
  const nextCursor = (notifRows?.length ?? 0) > PAGE_SIZE && last ? encodeInboxCursor(last) : null;

  const monitorStates = (stateRows || []).map((row: any) => ({
    targetId: row.target_id,
    propertyUid: row.property_uid,
    lastAttemptAt: row.last_attempt_at,
    lastSuccessAt: row.last_success_at,
    lastStatus: row.last_status,
    hasOpenApplication: row.has_open_application,
    hasCompletedEvent: row.has_completed_event,
  }));

  return NextResponse.json(
    { configured: true, userId: user.id, notifications, monitorStates, nextCursor },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function PATCH(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'Supabase 연결 설정이 필요합니다.' }, { status: 503 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ message: '로그인이 필요합니다.' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const ids = body?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      ids.some(id => typeof id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))) {
    return NextResponse.json({ message: '읽은 알림 목록을 확인해 주세요.' }, { status: 400 });
  }
  const { error } = await supabase
    .from('notifications')
    .update({ read: true })
    .eq('user_id', user.id)
    .in('id', ids)
    .eq('read', false);

  if (error) {
    return NextResponse.json({ message: '알림 읽음 처리에 실패했어요.' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
