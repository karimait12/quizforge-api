import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';

export async function GET(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data } = await client
    .from('usage_credits')
    .select('*')
    .eq('user_id', userData.user.id)
    .order('period_start', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: subscription } = await client
    .from('subscriptions')
    .select('plan, status, current_period_end')
    .eq('user_id', userData.user.id)
    .maybeSingle();

  return NextResponse.json({
    usage: data,
    plan: subscription?.plan ?? 'free',
    subscription: subscription ?? null,
    limits: {
      free: Number(process.env.MAX_QUESTIONS_FREE ?? 5),
      premium: Number(process.env.MAX_QUESTIONS_PREMIUM ?? 20),
    },
  });
}

// CORS preflight for browser clients (Expo web).
export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
