import type { NextRequest } from 'next/server';

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

function newId(): string {
  const cryptoRef = globalThis.crypto as Crypto | undefined;
  return typeof cryptoRef?.randomUUID === 'function'
    ? cryptoRef.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Trusts a caller-supplied ID only if it is a short opaque token. */
export function getOrCreateRequestId(req: NextRequest): string {
  const supplied = req.headers.get('x-request-id');
  return supplied && SAFE_REQUEST_ID.test(supplied) ? supplied : newId();
}

/** Used for rate-limit/log correlation only — never as proof of identity. */
export function getClientIp(req: NextRequest): string | null {
  const forwarded = req.headers.get('x-forwarded-for');
  const candidate = forwarded?.split(',')[0]?.trim() || req.headers.get('x-real-ip')?.trim();
  if (!candidate || candidate.length > 64) return null;
  return /^[\w.:-]+$/.test(candidate) ? candidate : null;
}
