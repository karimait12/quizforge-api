import type { GatewayContext } from './types.ts';

/**
 * Emits only whitelisted metadata. Tokens, bodies, query values, emails and
 * personal data are never included. Non-error events are sampled; 5xx always reported.
 */
export async function logGatewayFinish(
  ctx: GatewayContext,
  status: number,
  error?: unknown,
): Promise<void> {
  const durationMs = Date.now() - ctx.startedAt;
  const fields = {
    requestId: ctx.requestId,
    method: ctx.method,
    endpoint: ctx.path,
    status,
    durationMs,
    userId: ctx.auth?.userId ?? null,
    rateLimitBucket: ctx.rateLimit?.bucket ?? null,
  };

  try {
    const Sentry = await import('@sentry/nextjs');
    const tags = { requestId: ctx.requestId, endpoint: ctx.path, method: ctx.method };
    if (status >= 500) {
      Sentry.captureException(error ?? new Error(`Gateway ${status}`), { tags, extra: fields });
    } else if (status === 429 || status === 403) {
      const sample = Number(process.env.GATEWAY_LOG_SAMPLE_RATE ?? 0.1);
      if (Math.random() < (Number.isFinite(sample) ? sample : 0.1)) {
        Sentry.captureMessage('gateway_policy_block', {
          level: 'warning',
          tags,
          extra: fields,
        });
      }
    }
  } catch {
    // Monitoring must never affect the response.
  }

  console.info('[api-gateway]', JSON.stringify(fields));
}
