import { NextResponse, type NextRequest } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { newWatchTargets, watchTargetId } from '@/lib/monitor/watch-target';

function insufficientPoints(details: string | null) {
  let breakdown = '';
  try {
    const points = JSON.parse(details || '{}');
    if (Number.isSafeInteger(points.required) && Number.isSafeInteger(points.available)) {
      breakdown = ` (필요 ${points.required.toLocaleString('ko-KR')}P · 보유 ${points.available.toLocaleString('ko-KR')}P)`;
    }
  } catch { /* Some gateways omit error details. */ }
  return NextResponse.json({
    message: `등록에 필요한 포인트가 부족해요${breakdown}. 등록 건수를 줄이거나 공유 가능한 최신 등기를 올려 포인트를 모아 주세요.`,
  }, { status: 409 });
}

async function loadWatchlist(supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>, userId: string) {
  const { data, error } = await supabase
    .from('watchlists')
    .select('target_id, memo, notify_channel, created_at, alert_plan, alert_paid_until')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (!error && data) {
    return data.map((row: any) => ({
      targetId: row.target_id,
      memo: row.memo || '',
      notifyChannel: row.notify_channel || 'in_app',
      createdAt: row.created_at,
      alertPlan: row.alert_plan,
      alertPaidUntil: row.alert_paid_until,
    }));
  }

  // Fallback if 0003 migration columns (memo, notify_channel) are not yet applied
  const { data: fallback, error: fallbackError } = await supabase
    .from('watchlists')
    .select('target_id, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (fallbackError) throw new Error('관심 목록 조회 실패');
  return (fallback || []).map((row: any) => ({
    targetId: row.target_id,
    memo: '',
    notifyChannel: 'in_app' as const,
    createdAt: row.created_at,
  }));
}

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ configured: false, items: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ configured: true, items: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const items = await loadWatchlist(supabase, user.id);
  return NextResponse.json({ configured: true, items }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PUT(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'Supabase 연결 설정이 필요합니다.' }, { status: 503 });
  }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ message: '관리 물건을 저장하려면 로그인해 주세요.' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const targetId = typeof body?.targetId === 'string' ? body.targetId.trim() : '';
  const watched = body?.watched;
  const memo = typeof body?.memo === 'string' ? body.memo.slice(0, 120) : undefined;
  let pointsCharged = 0;

  if (!targetId || typeof watched !== 'boolean') {
    return NextResponse.json({ message: '저장할 등기 대상을 확인해 주세요.' }, { status: 400 });
  }

  if (watched) {
    if (!watchTargetId(targetId)) {
      const { data, error } = await supabase.from('properties').select('registry_unique_no').eq('id', targetId).maybeSingle();
      if (error) return NextResponse.json({ message: '등기 대상을 확인할 수 없습니다.' }, { status: 503 });
      if (!watchTargetId(data?.registry_unique_no)) {
        return NextResponse.json({ message: '부동산 고유번호가 확인된 물건만 등록할 수 있어요.' }, { status: 400 });
      }
    }
    const { data, error } = await supabase.rpc('register_watchlist_items', {
      p_items: [{ target_id: targetId, memo: memo ?? '' }],
    }).single<{ added: number; points_charged: number }>();
    if (error?.message === 'watchlist_points_insufficient') {
      return insufficientPoints(error.details);
    }
    if (error || !data) {
      return NextResponse.json({ message: '관심 물건을 저장하지 못했어요.' }, { status: 500 });
    }
    pointsCharged = data.points_charged;
  } else {
    const { error } = await supabase
      .from('watchlists')
      .delete()
      .eq('user_id', user.id)
      .eq('target_id', targetId);
    if (error) {
      return NextResponse.json({ message: '관심 물건에서 해제하지 못했어요.' }, { status: 500 });
    }
  }

  const items = await loadWatchlist(supabase, user.id);
  return NextResponse.json({
    configured: true,
    user: { id: user.id, email: user.email || '' },
    watchlist: items.map((item) => item.targetId),
    items,
    pointsCharged,
  });
}

// A delayed memo save must not recreate a subscription that the member just removed.
export async function PATCH(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ message: 'Supabase 연결 설정이 필요합니다.' }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ message: '로그인이 필요합니다.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.targetId !== 'string' || !body.targetId.trim() || typeof body?.memo !== 'string') {
    return NextResponse.json({ message: '관리 대상을 확인해 주세요.' }, { status: 400 });
  }
  const { error } = await supabase.from('watchlists').update({ memo: body.memo.slice(0, 120) })
    .eq('user_id', user.id).eq('target_id', body.targetId);
  if (error) return NextResponse.json({ message: '메모를 저장하지 못했습니다.' }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'Supabase 연결 설정이 필요합니다.' }, { status: 503 });
  }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ message: '일괄 등록하려면 로그인해 주세요.' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const rawItems: Array<{ targetId: string; memo?: string; notifyChannel?: string }> = Array.isArray(body?.items) ? body.items : [];
  if (rawItems.length === 0 || rawItems.length > 500) {
    return NextResponse.json({ message: '1건 이상 500건 이하로 일괄 등록해 주세요.' }, { status: 400 });
  }

  const existingItems = await loadWatchlist(supabase, user.id);
  const additions = newWatchTargets(rawItems, existingItems);
  if (!additions) {
    return NextResponse.json({ message: '각 행의 부동산 고유번호 14자리를 확인해 주세요.' }, { status: 400 });
  }
  if (!additions.length) {
    return NextResponse.json({ configured: true, added: 0, pointsCharged: 0, items: existingItems });
  }
  const { data, error } = await supabase.rpc('register_watchlist_items', {
    p_items: additions.map(item => ({ target_id: item.targetId, memo: item.memo ?? '' })),
  }).single<{ added: number; points_charged: number }>();
  if (error?.message === 'watchlist_points_insufficient') {
    return insufficientPoints(error.details);
  }
  if (error || !data) {
    return NextResponse.json({ message: '일괄 등록에 실패했어요.' }, { status: 500 });
  }

  const items = await loadWatchlist(supabase, user.id);
  return NextResponse.json(
    { configured: true, added: data.added, pointsCharged: data.points_charged, items },
    { status: 201 },
  );
}
