import AuthPageView from '@/components/AuthPageView';
import { getSupabaseConfig } from '@/lib/supabase/config';

export const dynamic = 'force-dynamic';

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { configured } = getSupabaseConfig();

  return (
    <AuthPageView
      initialMode="register"
      supabaseConfigured={configured}
      nextPath={params.next}
      initialError={params.error}
    />
  );
}
