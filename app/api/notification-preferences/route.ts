import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser, supabaseAdmin } from '@/lib/supabase-admin';
import { getPreferences, upsertPreferences } from '@/lib/notification-preferences';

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
  const prefs = await getPreferences(user.id);
  return NextResponse.json({ ok: true, preferences: prefs });
}

export async function PUT(req: NextRequest) {
  const user = await authenticate(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const prefs = await upsertPreferences(user.id, body);
  return NextResponse.json({ ok: true, preferences: prefs });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}