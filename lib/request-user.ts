import type { NextRequest } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';

/**
 * Resolves the caller from the bearer token using their own Supabase client.
 * RLS applies to every subsequent query made through the returned client.
 */
export async function requestUser(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;

  try {
    const client = supabaseForUser(token);
    const { data } = await client.auth.getUser(token);
    if (!data.user) return null;
    return { client, user: data.user, token };
  } catch {
    return null;
  }
}
