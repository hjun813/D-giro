import { NextResponse } from 'next/server';
import { REAL_SAMPLE_PROPERTY_IDS } from '@/lib/demo-catalog';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

/**
 * DELETE /api/test-samples
 * 실제 등기부 등록 파이프라인으로 올라간 테스트용 예시 PDF 10건만
 * Supabase DB 및 Storage에서 일괄 삭제합니다.
 */
export async function DELETE() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'Supabase 연결 설정이 필요합니다.' }, { status: 503 });
  }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ message: '예시 PDF를 삭제하려면 먼저 로그인해 주세요.' }, { status: 401 });
  }

  const { data: docs } = await supabase
    .from('registry_documents')
    .select('id, storage_path')
    .in('property_id', REAL_SAMPLE_PROPERTY_IDS)
    .eq('uploaded_by', user.id);

  const docIds = (docs || []).map((d) => d.id);
  const storagePaths = (docs || []).map((d) => d.storage_path).filter(Boolean) as string[];

  if (storagePaths.length > 0) {
    await supabase.storage.from('registry-originals').remove(storagePaths).catch(() => {});
  }

  if (docIds.length > 0) {
    const { error: docDelErr } = await supabase
      .from('registry_documents')
      .delete()
      .in('id', docIds)
      .eq('uploaded_by', user.id);

    if (docDelErr) {
      return NextResponse.json(
        { message: '예시 문서를 삭제하지 못했어요. Supabase에 0004_documents_delete_policy.sql을 적용해 주세요.' },
        { status: 500 },
      );
    }

    await supabase
      .from('point_ledger')
      .delete()
      .eq('user_id', user.id)
      .in('ref_id', docIds)
      .then(() => {}, () => {});
  }

  await supabase
    .from('watchlists')
    .delete()
    .eq('user_id', user.id)
    .in('target_id', REAL_SAMPLE_PROPERTY_IDS)
    .then(() => {}, () => {});

  // 본인 문서를 실제로 삭제했고, 해당 물건에 남은 공유 문서가 없을 때만 properties 메타데이터를 정리한다.
  if (docIds.length > 0) {
    const { data: remainingDocs } = await supabase
      .from('registry_documents')
      .select('property_id')
      .in('property_id', REAL_SAMPLE_PROPERTY_IDS);

    const remainingPropertyIds = new Set((remainingDocs || []).map((row) => row.property_id));
    const deletablePropertyIds = REAL_SAMPLE_PROPERTY_IDS.filter((id) => !remainingPropertyIds.has(id));

    if (deletablePropertyIds.length > 0) {
      await supabase
        .from('properties')
        .delete()
        .in('id', deletablePropertyIds)
        .then(() => {}, () => {});
    }
  }

  return NextResponse.json({
    ok: true,
    deletedCount: docIds.length,
  });
}
