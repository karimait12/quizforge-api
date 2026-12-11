import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser, supabaseAdmin } from '@/lib/supabase-admin';

export async function POST(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const message = String(body?.message ?? '').trim();
  if (!message) return NextResponse.json({ error: 'Message is required' }, { status: 400 });

  const { error } = await supabaseAdmin.from('user_feedback').insert({
    user_id: userData.user.id,
    feedback_type: String(body?.type ?? 'feedback'),
    message,
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}