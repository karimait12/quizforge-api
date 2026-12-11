import { NextRequest, NextResponse } from 'next/server';
import { requestUser } from '@/lib/request-user';
import { getBillingConfig, purchasesVerifiable } from '@/lib/billing-config';

/**
 * Authoritative plan state. The client cannot pass a plan here — everything is
 * derived from server-owned tables. Viewing Study Sets is deliberately never
 * gated by this endpoint: plan only affects how much *new* AI content you can
 * generate.
 */
export async function GET(req: NextRequest) {
  const auth = await requestUser(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { client, user } = auth;
  const [subscriptionResult, usageResult, config] = await Promise.all([
    client
      .from('subscriptions')
      .select('plan, status, current_period_start, current_period_end')
      .eq('user_id', user.id)
      .maybeSingle(),
    client
      .from('usage_credits')
      .select('monthly_limit, used_count, period_start, period_end')
      .eq('user_id', user.id)
      .order('period_start', { ascending: false })
      .limit(1)
      .maybeSingle(),
    getBillingConfig(),
  ]);

  const subscription = subscriptionResult.data;
  const usage = usageResult.data;
  const plan = subscription?.plan === 'premium' ? 'premium' : 'free';
  // The stored allowance can be stale for accounts upgraded before the Pro
  // credits migration. Always report the plan's real entitlement.
  const includedCredits = plan === 'premium' ? config.proCredits : config.freeCredits;

  return NextResponse.json({
    plan,
    status: subscription?.status ?? 'active',
    currentPeriodStart: subscription?.current_period_start ?? null,
    currentPeriodEnd: subscription?.current_period_end ?? null,
    usage: usage
      ? {
          monthlyLimit: includedCredits,
          usedCount: usage.used_count,
          periodStart: usage.period_start,
          periodEnd: usage.period_end,
        }
      : null,
    limits: {
      free: config.freeMaxQuestions,
      premium: config.premiumMaxQuestions,
      freeCredits: config.freeCredits,
      proCredits: config.proCredits,
    },
    purchasesEnabled: purchasesVerifiable(),
    source: 'server',
  });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
