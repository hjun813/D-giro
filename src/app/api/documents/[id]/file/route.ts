import { NextResponse, type NextRequest } from 'next/server';
import { canReadRegistryOriginal } from '@/lib/document-sharing';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

function htmlErrorResponse(message: string, status: number) {
  const escaped = message
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>등기부등본 PDF 열람 오류</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}.box{max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;text-align:center;box-shadow:0 12px 32px rgba(15,23,42,.08)}h1{font-size:18px;margin:0 0 10px}p{font-size:14px;color:#475569;line-height:1.5;margin:0 0 18px}button{height:40px;padding:0 18px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-size:14px;font-weight:700;cursor:pointer}</style></head><body><div class="box"><h1>PDF를 열람할 수 없어요</h1><p>${escaped}</p><button onclick="window.close()">창 닫기</button></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const isDirectView = request.nextUrl.searchParams.get('view') === '1';

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    const msg = 'Supabase 연결 설정이 필요합니다.';
    return isDirectView ? htmlErrorResponse(msg, 503) : NextResponse.json({ message: msg }, { status: 503 });
  }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    if (isDirectView) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('next', '/search');
      return NextResponse.redirect(loginUrl, 302);
    }
    return NextResponse.json({ message: '공유 등기 PDF를 열람하려면 로그인해 주세요.' }, { status: 401 });
  }

  const { data: doc, error } = await supabase
    .from('registry_documents')
    .select('uploaded_by, storage_path')
    .eq('id', id)
    .eq('uploaded_by', user.id)
    .single();

  if (error || !doc || !canReadRegistryOriginal(doc, user.id)) {
    const msg = 'PDF 원본은 업로더 본인만 열 수 있어요.';
    return isDirectView ? htmlErrorResponse(msg, 404) : NextResponse.json({ message: msg }, { status: 404 });
  }

  // Use the member's Storage policy too; a service key must not widen original access.
  const { data: signed, error: signError } = await supabase.storage
    .from('registry-originals')
    .createSignedUrl(doc.storage_path!, 300);

  if (signError || !signed?.signedUrl) {
    const msg = 'PDF 열람 링크를 만들지 못했어요.';
    return isDirectView ? htmlErrorResponse(msg, 500) : NextResponse.json({ message: msg }, { status: 500 });
  }

  if (isDirectView) {
    const redirectRes = NextResponse.redirect(signed.signedUrl, 302);
    redirectRes.headers.set('Cache-Control', 'no-store');
    return redirectRes;
  }

  return NextResponse.json(
    {
      url: signed.signedUrl,
      expiresIn: 300,
      pointsCharged: 0,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
