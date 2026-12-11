import type { GatewayContext, RateLimitPolicy, RateLimitSnapshot } from './types.ts';
import { tooManyRequests } from './errors.ts';

export type RateCheck = (
  userId: string,
  bucket: string,
  limit: number,
  windowSeconds: number,
) => Promise<boolean>;

/** Lazily loaded so tests can inject a deterministic fake. */
const defaultRateCheck: RateCheck = async (userId, bucket, limit, windowSeconds) => {
  const { checkRateLimit } = await import('../rate-limit.ts');
  return checkRateLimit(userId, bucket, limit, windowSeconds);
};

export async function enforceRateLimit(
  ctx: GatewayContext,
  policy: RateLimitPolicy,
  check: RateCheck = defaultRateCheck,
): Promise<void> {
  // Per-IP abuse protection is handled at the Vercel firewall/WAF for public
  // routes; the durable Postgres RPC enforces per-user/per-endpoint limits here.
  if (!ctx.auth) return;

  const windowSeconds = policy.windowSeconds ?? 3600;
  const allowed = await check(ctx.auth.userId, policy.bucket, policy.limit, windowSeconds);
  const resetAt = Math.ceil(Date.now() / 1000 / windowSeconds) * windowSeconds;
  const snapshot: RateLimitSnapshot = {
    bucket: policy.bucket,
    limit: policy.limit,
    resetAt,
    retryAfter: Math.max(1, resetAt - Math.floor(Date.now() / 1000)),
  };
  ctx.rateLimit = snapshot;

  if (!allowed) throw tooManyRequests(snapshot.retryAfter, { bucket: policy.bucket });
}
