import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ message: '저장소 연결이 필요합니다.' }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ message: '로그인해 주세요.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || !Number.isSafeInteger(body.expectedCount) || body.expectedCount < 1 || body.expectedCount > 10_000 ||
      (body.targetId !== undefined && (typeof body.targetId !== 'string' || !body.targetId.trim() || body.targetId.length > 128))) {
    return NextResponse.json({ message: '알림 연장 대상을 다시 확인해 주세요.' }, { status: 400 });
  }
  const { data, error } = await supabase.rpc('renew_registry_alerts', {
    p_target_id: body.targetId ?? null, p_expected_count: body.expectedCount,
  }).single<{ renewed: number; points_charged: number }>();
  if (error?.message === 'watchlist_points_insufficient') {
    return NextResponse.json({ message: '포인트가 부족해요. 공유 가능한 최신 등기를 공유하고 다시 시도해 주세요.' }, { status: 409 });
  }
  if (error?.message === 'watchlist_renew_scope_changed') {
    return NextResponse.json({ message: '만료된 물건 목록이 달라졌어요. 새로고침한 뒤 다시 확인해 주세요.' }, { status: 409 });
  }
  if (error || !data) return NextResponse.json({ message: '알림을 연장하지 못했어요.' }, { status: 503 });
  return NextResponse.json({ renewed: data.renewed, pointsCharged: data.points_charged });
}
