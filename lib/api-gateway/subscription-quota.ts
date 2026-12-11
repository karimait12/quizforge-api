import type { GatewayContext, SubscriptionSnapshot } from './types.ts';
import { forbidden, quotaExceeded, unauthorized } from './errors.ts';

function asNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Server-owned entitlement snapshot. Reads the same tables the legacy billing
 * endpoints use; it never accepts a plan or quota from the request.
 * Cached on GatewayContext so a request performs at most one pair of queries.
 */
export async function getSubscription(ctx: GatewayContext): Promise<SubscriptionSnapshot | null> {
  if (!ctx.auth) return null;
  if (ctx.subscription !== undefined) return ctx.subscription;
  if (!ctx.subscriptionPromise) {
    ctx.subscriptionPromise = loadSubscription(ctx)
      .then((snapshot) => {
        ctx.subscription = snapshot;
        return snapshot;
      })
      .finally(() => {
        ctx.subscriptionPromise = null;
      });
  }
  return ctx.subscriptionPromise;
}

async function loadSubscription(ctx: GatewayContext): Promise<SubscriptionSnapshot | null> {
  if (!ctx.auth) return null;
  try {
    const { client, userId } = ctx.auth;
    const [subscriptionResult, usageResult] = await Promise.all([
      client
        .from('subscriptions')
        .select('plan, status, current_period_start, current_period_end')
        .eq('user_id', userId)
        .maybeSingle(),
      client
        .from('usage_credits')
        .select('monthly_limit, used_count, period_start, period_end')
        .eq('user_id', userId)
        .order('period_start', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const row = subscriptionResult.data as Record<string, unknown> | null | undefined;
    const plan = row?.plan === 'premium' ? 'premium' : 'free';
    const status = typeof row?.status === 'string' ? row.status : 'active';
    const isPremium = plan === 'premium' && ['active', 'trialing'].includes(status);
    const usage = usageResult.data as Record<string, unknown> | null | undefined;
    const monthlyLimit = asNumber(usage?.monthly_limit);
    const usedCount = asNumber(usage?.used_count);

    const snapshot: SubscriptionSnapshot = {
      plan,
      status,
      isPremium,
      currentPeriodStart: typeof row?.current_period_start === 'string' ? row.current_period_start : null,
      currentPeriodEnd: typeof row?.current_period_end === 'string' ? row.current_period_end : null,
      usage: usage
        ? {
            monthlyLimit,
            usedCount,
            remaining: Math.max(0, monthlyLimit - usedCount),
            periodStart: typeof usage.period_start === 'string' ? usage.period_start : null,
            periodEnd: typeof usage.period_end === 'string' ? usage.period_end : null,
          }
        : null,
    };
    ctx.subscription = snapshot;
    return snapshot;
  } catch {
    // Fail open here: the existing atomic reserve RPC remains the authoritative
    // quota gate. A monitoring read must never break generation by itself.
    ctx.subscription = null;
    return null;
  }
}

export async function requirePremium(ctx: GatewayContext): Promise<void> {
  if (!ctx.auth) throw unauthorized('Authentication required');
  const subscription = await getSubscription(ctx);
  if (!subscription?.isPremium) {
    throw forbidden('A premium subscription is required for this feature.', 'PREMIUM_REQUIRED');
  }
}

/** Read-only preflight: fails fast, but does not consume a credit. */
export async function enforceQuota(ctx: GatewayContext): Promise<void> {
  if (!ctx.auth) throw forbidden('Authentication required', 'UNAUTHORIZED');
  const subscription = await getSubscription(ctx);
  if (!subscription?.usage || subscription.usage.remaining > 0) return;
  throw quotaExceeded(subscription.usage.periodEnd ?? subscription.currentPeriodEnd);
}
