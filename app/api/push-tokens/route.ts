import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser, supabaseAdmin } from '@/lib/supabase-admin';
import { registerPushTokenForUser } from '@/lib/push-tokens/register';

async function authenticate(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const client = supabaseForUser(token);
  const { data } = await client.auth.getUser(token);
  return data.user ?? null;
}

export async function POST(req: NextRequest) {
  const user = await authenticate(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const pushToken = String(body?.token ?? '').trim();
  if (!pushToken) return NextResponse.json({ error: 'Token is required' }, { status: 400 });

  // After a successful upsert, a first token triggers the welcome push
  // (exactly-once via runAutomation's claim; failures never break this
  // registration response).
  const result = await registerPushTokenForUser({
    userId: user.id,
    token: pushToken,
    platform: String(body?.platform ?? 'unknown'),
    provider: String(body?.provider ?? 'expo'),
    timezone: body?.timezone ? String(body.timezone) : undefined,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({ ok: true, token: pushToken });
}

// Lets a device verify that its token actually reached the backend.
export async function GET(req: NextRequest) {
  const user = await authenticate(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabaseAdmin
    .from('push_tokens')
    .select('token, platform, provider, updated_at, last_seen_at')
    .eq('user_id', user.id)
    .order('last_seen_at', { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  return NextResponse.json({ ok: true, count: data?.length ?? 0, tokens: data ?? [] });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
