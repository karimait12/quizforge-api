import type { NextRequest, NextResponse } from 'next/server';
import { GatewayError, codeForStatus, internal } from './errors.ts';

type LegacyHandler = (
  req: NextRequest,
  routeContext?: any, // Next.js passes { params: Promise<...> } for dynamic routes.
) => Promise<NextResponse> | NextResponse;

/**
 * Calls an existing API route handler directly and converts its response into
 * gateway data. Business logic stays in the original handler — no rewrites,
 * no internal HTTP hop, no duplicated queries.
 */
export async function fromLegacy<T = unknown>(
  handler: LegacyHandler,
  req: NextRequest,
  routeContext?: unknown,
): Promise<T> {
  let res: NextResponse;
  try {
    res = await handler(req, routeContext as any);
  } catch (error) {
    // Route handlers are expected to return JSON errors; a thrown value is opaque.
    throw error;
  }

  if (res.status === 204) return undefined as T;

  let body: any;
  try {
    const text = await res.text();
    body = text ? JSON.parse(text) : null;
  } catch {
    if (!res.ok) throw internal();
    return undefined as T;
  }

  if (!res.ok) {
    // v1 normalizes the legacy 402 quota response to 403 QUOTA_EXCEEDED.
    const wasQuota = res.status === 402;
    const status = wasQuota ? 403 : res.status;
    const errorValue = body?.error;
    if (errorValue && typeof errorValue === 'object') {
      throw new GatewayError(
        status,
        wasQuota
          ? 'QUOTA_EXCEEDED'
          : typeof errorValue.code === 'string' && errorValue.code
            ? codeForLegacyCode(errorValue.code, status)
            : codeForStatus(status),
        typeof errorValue.message === 'string' ? errorValue.message : 'Request failed',
      );
    }
    const message = typeof errorValue === 'string' && errorValue ? errorValue : 'Request failed';
    throw new GatewayError(status, wasQuota ? 'QUOTA_EXCEEDED' : codeForStatus(status), message.slice(0, 300));
  }

  return body as T;
}

function codeForLegacyCode(code: string, status: number): string {
  if (status === 402) return 'QUOTA_EXCEEDED';
  if (status === 429) return 'TOO_MANY_REQUESTS';
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : codeForStatus(status);
}
