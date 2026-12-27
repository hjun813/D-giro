import { NextResponse } from 'next/server';
import { getKstDayBounds } from '@/lib/points-config';
import { getSupabaseConfig } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function GET() {
  const { configured } = getSupabaseConfig();
  if (!configured) {
    return NextResponse.json({ configured: false, balance: 0, ledger: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ configured: false, balance: 0, ledger: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ configured: true, balance: 0, ledger: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const { startIso, endIso } = getKstDayBounds();
  const [{ data, error }, { data: rawBalance, error: balanceError }, { count: dailyViewsUsed, error: countError }] = await Promise.all([
    supabase.from('point_ledger')
      .select('id, delta, reason, ref_id, note, created_at')
      .eq('user_id', user.id).order('created_at', { ascending: false }).limit(100),
    supabase.rpc('registry_member_balance'),
    supabase.from('point_ledger').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
      .eq('reason', 'document_view').gte('created_at', startIso).lt('created_at', endIso),
  ]);
  const balance = Number(rawBalance);
  if (error || balanceError || countError || rawBalance === null || !Number.isSafeInteger(balance)) {
    return NextResponse.json(
      { configured: true, migrationPending: true, message: '포인트 잔액을 불러오지 못했습니다.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const rows = data || [];
  return NextResponse.json(
    {
      configured: true,
      balance,
      dailyViewsUsed: dailyViewsUsed || 0,
      ledger: rows.map((row) => ({
        id: row.id,
        delta: row.delta,
        reason: row.reason,
        refId: row.ref_id,
        note: row.note || '',
        createdAt: row.created_at,
      })),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
