import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return NextResponse.json({ message: '열람 형식을 확인해 주세요.' }, { status: 415, headers });
  }
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ message: '등기 요약을 찾지 못했어요.' }, { status: 404, headers });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ message: '등기 요약 연결을 확인해 주세요.' }, { status: 503, headers });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ message: '로그인 후 열람할 수 있어요.' }, { status: 401, headers });

  const { data, error } = await supabase.rpc('open_shared_registry_summary', { p_document_id: id });
  if (error) return NextResponse.json({ message: '등기 요약을 열지 못했어요.' }, { status: 503, headers });
  if (data?.outcome === 'insufficient_points') {
    return NextResponse.json({ message: '오늘 무료 열람을 모두 사용했고 포인트가 부족해요.' }, { status: 402, headers });
  }
  if (data?.outcome !== 'ok') {
    return NextResponse.json({ message: '공유된 등기 요약을 찾지 못했어요.' }, { status: 404, headers });
  }
  return NextResponse.json(data, { headers });
}
