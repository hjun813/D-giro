import { cookies } from 'next/headers';
import DeunggiroApp from '@/components/DeunggiroApp';

export default async function HomePage() {
  const cookieStore = await cookies();
  const hasEntered = cookieStore.get('deunggiro_entered')?.value === '1';
  const hasAuthCookie = cookieStore
    .getAll()
    .some((c) => c.name.startsWith('sb-') && c.name.includes('auth-token'));

  const initialShowLanding = !hasEntered && !hasAuthCookie;

  return <DeunggiroApp initialTab="search" initialShowLanding={initialShowLanding} />;
}
