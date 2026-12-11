import type { NextRequest } from 'next/server';
import type { AuthContext } from './types.ts';

export type TokenVerifier = (token: string) => Promise<AuthContext | null>;

/** Lazily loaded so gateway unit tests do not need Supabase env vars at import time. */
const verifyWithSupabase: TokenVerifier = async (token) => {
  const { requestUser } = await import('../request-user.ts');
  const auth = await requestUser({
    headers: new Headers({ authorization: `Bearer ${token}` }),
  } as NextRequest);
  if (!auth) return null;
  return {
    userId: auth.user.id,
    email: auth.user.email,
    token,
    client: auth.client,
  };
};

export function extractBearerToken(req: NextRequest): string | null {
  const match = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token && token.length <= 8192 ? token : null;
}

export async function authenticate(
  req: NextRequest,
  verify: TokenVerifier = verifyWithSupabase,
): Promise<AuthContext | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  try {
    return await verify(token);
  } catch {
    return null;
  }
}
