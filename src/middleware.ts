import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseConfig } from '@/lib/supabase/config';

const PROTECTED_PREFIXES = ['/search', '/guide'];
const AUTH_ROUTES = ['/login', '/register'];

export async function middleware(request: NextRequest) {
  const { url, anonKey, configured } = getSupabaseConfig();
  if (!configured) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  const isAuthRoute = AUTH_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`));
  const isUpdatePasswordMode = pathname === '/login' && request.nextUrl.searchParams.get('mode') === 'update-password';

  if (isProtected && !user) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = '';
    loginUrl.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  if (isAuthRoute && user && !isUpdatePasswordMode) {
    const nextParam = request.nextUrl.searchParams.get('next');
    const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/search';
    const destUrl = request.nextUrl.clone();
    destUrl.pathname = safeNext.split('?')[0];
    destUrl.search = safeNext.includes('?') ? `?${safeNext.split('?').slice(1).join('?')}` : '';
    return NextResponse.redirect(destUrl);
  }

  const forwarded = new Headers(request.headers);
  forwarded.set('x-dgiro-initial-auth', user ? 'authenticated' : 'anonymous');
  const next = NextResponse.next({ request: { headers: forwarded } });
  for (const cookie of response.cookies.getAll()) next.cookies.set(cookie);
  return next;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|assets/|samples/|favicon\\.ico).*)'],
};
