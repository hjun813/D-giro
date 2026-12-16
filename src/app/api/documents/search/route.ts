import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const headers = { 'Cache-Control': 'private, no-store' };

type CatalogRow = {
  id: string; registry_unique_no: string | null; address: string; property_type: string;
  building_name: string; unit_name: string | null; area_text: string | null; structure: string | null;
  document_id: string; issued_at: string | null; document_created_at: string;
  uploaded_by_me: boolean; has_pdf: boolean;
};

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get('q')?.normalize('NFKC').trim() ?? '';
  if (query.length < 2 || query.length > 100 || /[\p{Cc}\p{Cf}]/u.test(query)) {
    return NextResponse.json({ message: '검색어는 2~100자로 입력해 주세요.' }, { status: 400, headers });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ message: '등기 검색을 사용할 수 없어요.' }, { status: 503, headers });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ message: '로그인 후 검색할 수 있어요.' }, { status: 401, headers });
  const { data, error } = await supabase.rpc('search_member_registry_catalog', { p_query: query, p_limit: 50 });
  if (error || !Array.isArray(data)) {
    return NextResponse.json({ message: '공유 등기를 검색하지 못했어요.' }, { status: 503, headers });
  }
  const rows = data as CatalogRow[];
  return NextResponse.json({
    properties: rows.map(({ id, registry_unique_no, address, property_type, building_name, unit_name, area_text, structure }) => ({
      id, registry_unique_no, address, property_type, building_name, unit_name, area_text, structure,
    })),
    documents: rows.map(({ document_id, id, issued_at, document_created_at, uploaded_by_me, has_pdf }) => ({
      id: document_id, property_id: id, issued_at, created_at: document_created_at, uploaded_by_me, has_pdf,
    })),
  }, { headers });
}
