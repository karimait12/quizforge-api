import type { NextRequest, NextResponse } from 'next/server';

/**
 * Single source of truth for API CORS.
 *
 * Only exact, explicitly allowed origins are reflected — never `*`. The local
 * Expo web/mobile development origins are allowed by default; set
 * ALLOW_LOCAL_ORIGINS=false in a locked-down production environment to disable
 * them. Additional origins come from ALLOWED_ORIGINS (comma separated).
 *
 * Every API response (success, 401/403/404/503, and OPTIONS preflight) must go
 * through apiCorsHeaders/withApiCors so browser clients never see a CORS error
 * masking the real status code.
 */

export const API_CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
export const API_CORS_HEADERS =
  'Authorization, Content-Type, x-maintenance-bypass, x-admin-token';
export const API_CORS_EXPOSE_HEADERS =
  'X-Request-Id, X-Response-Ms, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset';

const LOCAL_ORIGINS = [
  'http://localhost:8081',
  'http://localhost:19000',
  'http://localhost:19006',
  'http://localhost:3000',
] as const;

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function allowedOrigins(): Set<string> {
  const configured = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  const allowLocal =
    process.env.NODE_ENV !== 'production' || process.env.ALLOW_LOCAL_ORIGINS !== 'false';
  return new Set<string>([
    ...(allowLocal ? LOCAL_ORIGINS : []),
    ...configured,
  ]);
}

/** CORS headers for a request. ACAO is only emitted for an exact allow-list match. */
export function apiCorsHeaders(req: NextRequest): Headers {
  const headers = new Headers();
  const origin = normalizeOrigin(req.headers.get('origin') ?? '');
  if (origin && allowedOrigins().has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  }
  headers.set('Vary', 'Origin');
  headers.set('Access-Control-Allow-Methods', API_CORS_METHODS);
  headers.set('Access-Control-Allow-Headers', API_CORS_HEADERS);
  headers.set('Access-Control-Expose-Headers', API_CORS_EXPOSE_HEADERS);
  headers.set('Access-Control-Max-Age', '86400');
  return headers;
}

/** Copy CORS headers onto any API response, preserving an existing Vary header. */
export function withApiCors(req: NextRequest, response: NextResponse): NextResponse {
  for (const [key, value] of apiCorsHeaders(req)) {
    if (key.toLowerCase() === 'vary') {
      const existing = response.headers.get('Vary');
      const values: string[] = (existing ? existing.split(',') : [])
        .map((item: string) => item.trim())
        .filter(Boolean);
      if (!values.some((item: string) => item.toLowerCase() === 'origin')) values.push('Origin');
      response.headers.set('Vary', values.join(', '));
    } else {
      response.headers.set(key, value);
    }
  }
  return response;
}

/** True for an API CORS preflight. Must be answered before any auth or redirect. */
export function isApiPreflight(req: NextRequest): boolean {
  return req.nextUrl.pathname.startsWith('/api/') && req.method === 'OPTIONS';
}
