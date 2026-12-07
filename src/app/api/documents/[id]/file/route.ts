import { NextResponse, type NextRequest } from 'next/server';
import { calculatePdfViewCharge, getKstDayBounds, POINTS_CONFIG } from '@/lib/points-config';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'Supabase 연결 설정이 필요합니다.' }, { status: 503 });
  }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ message: '공유 등기 PDF를 열람하려면 로그인해 주세요.' }, { status: 401 });
  }

  const { data: doc, error } = await supabase
    .from('registry_documents')
    .select('id, property_id, uploaded_by, storage_path, status')
    .eq('id', id)
    .single();

  if (error || !doc || !doc.storage_path) {
    return NextResponse.json({ message: '열람할 PDF 파일을 찾지 못했어요.' }, { status: 404 });
  }

  if (doc.status !== 'published' && doc.uploaded_by !== user.id) {
    return NextResponse.json({ message: '공개되지 않은 등기 자료예요.' }, { status: 403 });
  }

  // 본인 업로드가 아닌 경우 하루 10회 무료 후 건당 10P 차감 (이미 열람한 문서 제외, best-effort)
  let pointsCharged = 0;
  let dailyViewsUsed = 0;

  if (doc.uploaded_by !== user.id) {
    const { startIso, endIso } = getKstDayBounds();
    const [{ data: alreadyViewed }, { data: todayViews }] = await Promise.all([
      supabase
        .from('point_ledger')
        .select('id')
        .eq('user_id', user.id)
        .eq('reason', 'document_view')
        .eq('ref_id', doc.id)
        .limit(1),
      supabase
        .from('point_ledger')
        .select('id')
        .eq('user_id', user.id)
        .eq('reason', 'document_view')
        .gte('created_at', startIso)
        .lt('created_at', endIso),
    ]);

    const already = Boolean(alreadyViewed && alreadyViewed.length > 0);
    const todayCountBefore = todayViews?.length || 0;
    const charge = calculatePdfViewCharge(todayCountBefore, already);
    pointsCharged = charge.cost;
    dailyViewsUsed = charge.usedTodayAfter;

    if (!already) {
      await supabase.from('point_ledger').insert({
        user_id: user.id,
        delta: -charge.cost,
        reason: 'document_view',
        ref_id: doc.id,
        note: charge.isFree
          ? `${doc.property_id} 공유 등기 PDF 조회 (일 무료 ${charge.usedTodayAfter}/${POINTS_CONFIG.dailyFreeViews}회)`
          : `${doc.property_id} 공유 등기 PDF 조회 (무료 횟수 초과 -${charge.cost}${POINTS_CONFIG.unit})`,
      }).then(() => {}, () => {});
    }
  }

  // 위에서 인증 사용자 및 공개(published)/소유자 권한을 검증했으므로,
  // 서비스 키가 있으면 Storage RLS(타 계정 폴더 제한)와 무관하게 Signed URL을 안정적으로 생성한다.
  const storageClient = createSupabaseAdminClient() ?? supabase;
  const { data: signed, error: signError } = await storageClient.storage
    .from('registry-originals')
    .createSignedUrl(doc.storage_path, 300);

  if (signError || !signed?.signedUrl) {
    console.error('Supabase createSignedUrl failed:', signError?.message, {
      docId: doc.id,
      storagePath: doc.storage_path,
      usedAdminClient: storageClient !== supabase,
    });
    return NextResponse.json(
      {
        message: `PDF 열람 링크 생성 실패 (${signError?.message || 'Storage 정책 확인 필요'}). 0003 마이그레이션 또는 SUPABASE_SERVICE_ROLE_KEY 설정을 확인해 주세요.`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      url: signed.signedUrl,
      expiresIn: 300,
      pointsCharged,
      dailyViewsUsed,
      dailyFreeViews: POINTS_CONFIG.dailyFreeViews,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
