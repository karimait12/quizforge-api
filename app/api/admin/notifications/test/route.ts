import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { isExpoPushToken, sendExpoPush } from '@/lib/notifications';

// Send one real push to a token (or all tokens of one user) for end-to-end testing.
export async function POST(req: NextRequest) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, 'notifications:write')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const title = String(body?.title ?? 'QuizForge test').trim();
  const text = String(body?.body ?? 'Push notifications are working.').trim();

  let tokens: string[] = [];
  if (body?.token) {
    tokens = [String(body.token).trim()];
  } else if (body?.userId) {
    const { data } = await supabaseAdmin
      .from('push_tokens')
      .select('token')
      .eq('user_id', String(body.userId));
    tokens = (data ?? []).map((item: any) => item.token);
  } else {
    return NextResponse.json({ error: 'Provide token or userId' }, { status: 400 });
  }

  const valid = tokens.filter(isExpoPushToken);
  if (!valid.length) {
    return NextResponse.json({ error: 'No valid Expo push token found' }, { status: 400 });
  }

  const result = await sendExpoPush(valid, title, text, { url: '/(tabs)/home' });
  return NextResponse.json({
    ok: result.ok,
    requested: valid.length,
    tickets: result.tickets,
    errors: result.errors,
    hint: 'Tickets only mean Expo accepted the message. Check receipts ~15 minutes later.',
  });
}
