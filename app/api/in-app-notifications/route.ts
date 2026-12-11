import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser, supabaseAdmin } from '@/lib/supabase-admin';

async function authenticate(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const client = supabaseForUser(token);
  const { data } = await client.auth.getUser();
  return data.user ?? null;
}

export async function GET(req: NextRequest) {
  const user = await authenticate(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(req.url);
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 50), 100);
  const unreadOnly = url.searchParams.get('unread') === '1';

  let query = supabaseAdmin
    .from('in_app_notifications')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (unreadOnly) query = query.is('read_at', null);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  // filter expired
  const now = Date.now();
  const items = (data ?? []).filter((item: any) => !item.expires_at || new Date(item.expires_at).getTime() > now);

  const { count } = await supabaseAdmin
    .from('in_app_notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .is('read_at', null);

  return NextResponse.json({ ok: true, items, unreadCount: count ?? 0 });
}

export async function POST(req: NextRequest) {
  const user = await authenticate(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const id = String(body?.id ?? '').trim();
  const action = String(body?.action ?? 'read');
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  const patch: any = {};
  if (action === 'read') patch.read_at = new Date().toISOString();
  if (action === 'click') { patch.clicked_at = new Date().toISOString(); patch.read_at = new Date().toISOString(); }

  const { error } = await supabaseAdmin
    .from('in_app_notifications')
    .update(patch)
    .eq('id', id)
    .eq('user_id', user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}