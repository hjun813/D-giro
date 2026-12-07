import { cookies } from 'next/headers';
import DeunggiroApp from '@/components/DeunggiroApp';
import LandingPage from '@/components/LandingPage';
import { getSupabaseConfig } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const { configured } = getSupabaseConfig();

  if (configured) {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = supabase ? await supabase.auth.getUser() : { data: { user: null } };

    if (!user) {
      return <LandingPage requireAuth />;
    }

    return <DeunggiroApp initialTab="search" initialShowLanding={false} />;
  }

  const cookieStore = await cookies();
  const hasEntered = cookieStore.get('deunggiro_entered')?.value === '1';

  return <DeunggiroApp initialTab="search" initialShowLanding={!hasEntered} />;
}
