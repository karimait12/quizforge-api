import { NextResponse } from 'next/server';
import type { GatewayContext, GatewayPolicy } from './types.ts';
import type { GatewayError } from './errors.ts';

function responseHeaders(ctx: GatewayContext, policy?: GatewayPolicy): Record<string, string> {
  const cacheMaxAge = policy?.cacheMaxAge ?? 300;
  const headers: Record<string, string> = {
    'X-Request-Id': ctx.requestId,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control':
      policy?.cache === 'public'
        ? `public, max-age=${cacheMaxAge}, s-maxage=${cacheMaxAge}, stale-while-revalidate=${cacheMaxAge * 2}`
        : 'private, no-store',
  };
  if (ctx.rateLimit) {
    headers['X-RateLimit-Limit'] = String(ctx.rateLimit.limit);
    headers['X-RateLimit-Reset'] = String(ctx.rateLimit.resetAt);
  }
  return headers;
}

export function gatewaySuccess<T>(
  data: T,
  ctx: GatewayContext,
  policy?: GatewayPolicy,
  init?: { status?: number; headers?: Record<string, string> },
): NextResponse {
  return NextResponse.json(
    {
      success: true,
      data,
      meta: { requestId: ctx.requestId, ...(ctx.rateLimit ? { rateLimit: ctx.rateLimit } : {}) },
    },
    {
      status: init?.status ?? 200,
      headers: { ...responseHeaders(ctx, policy), ...(init?.headers ?? {}) },
    },
  );
}

export function gatewayFailure(
  error: GatewayError,
  ctx: GatewayContext,
  policy?: GatewayPolicy,
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
      meta: {
        requestId: ctx.requestId,
        ...(error.meta ?? {}),
        ...(ctx.rateLimit ? { rateLimit: ctx.rateLimit } : {}),
      },
    },
    {
      status: error.status,
      headers: { ...responseHeaders(ctx, policy), ...(error.extraHeaders ?? {}) },
    },
  );
}
