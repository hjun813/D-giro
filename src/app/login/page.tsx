import AuthPageView, { type AuthView } from '@/components/AuthPageView';
import { getSupabaseConfig } from '@/lib/supabase/config';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; mode?: string; reason?: string }>;
}) {
  const params = await searchParams;
  const { configured } = getSupabaseConfig();
  const initialMode: AuthView =
    params.mode === 'update-password'
      ? 'update-password'
      : params.mode === 'reset'
        ? 'reset'
        : 'login';

  return (
    <AuthPageView
      initialMode={initialMode}
      supabaseConfigured={configured}
      nextPath={params.next}
      initialError={params.error}
      idleSignedOut={params.reason === 'idle'}
    />
  );
}
