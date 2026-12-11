import type { NextRequest, NextResponse } from 'next/server';
import type { GatewayContext, GatewayHandler, GatewayPolicy } from './types.ts';
import { authenticate } from './auth.ts';
import { authorize } from './authorization.ts';
import { enforceRateLimit } from './rate-limit.ts';
import { validateRequest } from './validation.ts';
import { enforceQuota } from './subscription-quota.ts';
import { getClientIp, getOrCreateRequestId } from './request-id.ts';
import { gatewayFailure, gatewaySuccess } from './responses.ts';
import { logGatewayFinish } from './logger.ts';
import { toGatewayError } from './errors.ts';

/**
 * Single policy pipeline for /api/v1/* handlers.
 * Order: authenticate → authorize → rate limit → validate → quota → handler.
 * Auth runs before validation so unauthenticated callers only ever see 401,
 * never validation details. All state is request-local (stateless on Vercel).
 */
export function withGateway<T>(
  policy: GatewayPolicy,
  handler: GatewayHandler<T>,
): (req: NextRequest, routeContext?: unknown) => Promise<NextResponse> {
  return async function gatewayRoute(req: NextRequest, routeContext?: unknown): Promise<NextResponse> {
    const ctx: GatewayContext = {
      requestId: getOrCreateRequestId(req),
      method: req.method,
      path: req.nextUrl.pathname,
      startedAt: Date.now(),
      auth: null,
      ip: getClientIp(req),
    };

    try {
      if (policy.auth !== 'public') {
        ctx.auth = await authenticate(req);
      }
      await authorize(policy, ctx);
      if (policy.rateLimit) await enforceRateLimit(ctx, policy.rateLimit);
      const validated = await validateRequest(req, policy);
      if (policy.quotaPreflight) await enforceQuota(ctx);

      const data = await handler(validated.forward, ctx, routeContext);
      const response = gatewaySuccess(data, ctx, policy);
      await logGatewayFinish(ctx, response.status);
      return response;
    } catch (error) {
      const gatewayError = toGatewayError(error);
      const response = gatewayFailure(gatewayError, ctx, policy);
      await logGatewayFinish(ctx, response.status, error);
      return response;
    }
  };
}

export { fromLegacy } from './legacy.ts';
export { GatewayError, toGatewayError } from './errors.ts';
export { rateLimitPreset, maxBodyBytes } from './config.ts';
export type {
  GatewayContext,
  GatewayEnvelope,
  GatewayErrorEnvelope,
  GatewayHandler,
  GatewayPolicy,
  RateLimitPolicy,
  SubscriptionSnapshot,
} from './types.ts';
