import { NextRequest, NextResponse } from 'next/server';
import { requestUser } from '@/lib/request-user';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getBillingConfig, purchasesVerifiable } from '@/lib/billing-config';

type Entitlement = {
  expires_date?: string | null;
  expiration_date?: string | null;
  is_active?: boolean;
};

function readSubscriberId(body: Record<string, unknown>): string | null {
  const value = body.appUserId;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Verifies a purchase against the store provider from the backend. The client
 * may only submit identifiers; it can never submit a plan or entitlement.
 * When no verifier is configured we return the server-owned state and grant
 * nothing. A failed verification never changes the subscription row.
 */
export async function POST(req: NextRequest) {
  const auth = await requestUser(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const requestedId = readSubscriberId(body);
  if (requestedId && requestedId !== auth.user.id) {
    return NextResponse.json({ error: 'Purchase identity mismatch.' }, { status: 403 });
  }

  const { client, user } = auth;
  const productId = typeof body.productId === 'string' ? body.productId.slice(0, 120) : null;
  const transactionId =
    typeof body.transactionId === 'string' ? body.transactionId.slice(0, 120) : null;
  const platform =
    typeof body.platform === 'string' && ['ios', 'android', 'web'].includes(body.platform)
      ? body.platform
      : 'unknown';

  const { data: current } = await client
    .from('subscriptions')
    .select('plan, status, current_period_end')
    .eq('user_id', user.id)
    .maybeSingle();

  const currentPlan = current?.plan === 'premium' ? 'premium' : 'free';

  if (!purchasesVerifiable()) {
    return NextResponse.json({
      ok: false,
      verified: false,
      plan: currentPlan,
      status: current?.status ?? 'active',
      purchasesEnabled: false,
      message: 'Purchases are not configured on this server yet. No plan change was made.',
    });
  }

  const secret = process.env.REVENUECAT_SECRET_API_KEY as string;
  let subscriber: any = null;
  try {
    const response = await fetch(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(user.id)}`,
      {
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        cache: 'no-store',
      }
    );
    if (!response.ok) throw new Error(`Verifier responded ${response.status}`);
    subscriber = await response.json();
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        verified: false,
        plan: currentPlan,
        purchasesEnabled: true,
        error: 'Could not verify this purchase right now. Please try again.',
        detail: error instanceof Error ? error.message : 'Unknown verifier error',
      },
      { status: 502 }
    );
  }

  const config = await getBillingConfig();
  const entitlements: Record<string, Entitlement> = subscriber?.entitlements ?? {};
  const isActive = (value?: Entitlement | null): boolean => {
    if (!value || value.is_active === false) return false;
    // RevenueCat omits inactive entitlements from this response. A missing
    // expiration means a lifetime entitlement; a past one means expired.
    const expiry = value.expires_date ?? value.expiration_date ?? null;
    if (!expiry) return true;
    const expiresAt = new Date(expiry).getTime();
    return Number.isNaN(expiresAt) ? true : expiresAt > Date.now();
  };
  const activeKey = isActive(entitlements['pro'])
    ? 'pro'
    : Object.entries(entitlements).find(([, value]) => isActive(value))?.[0] ?? null;

  const entitlement = activeKey ? entitlements[activeKey] : null;
  const expiresAt =
    entitlement?.expires_date ?? entitlement?.expiration_date ?? null;
  const parsedExpiry = expiresAt ? new Date(expiresAt) : null;
  const currentPeriodEnd =
    parsedExpiry && !Number.isNaN(parsedExpiry.getTime()) ? parsedExpiry.toISOString() : null;

  const verifiedPlan = activeKey ? 'premium' : 'free';
  const verifiedStatus = activeKey ? 'active' : 'canceled';

  const { error: upsertError } = await supabaseAdmin.from('subscriptions').upsert(
    {
      user_id: user.id,
      plan: verifiedPlan,
      status: verifiedStatus,
      current_period_start: activeKey ? new Date().toISOString() : null,
      current_period_end: currentPeriodEnd,
    },
    { onConflict: 'user_id' }
  );

  if (upsertError) {
    return NextResponse.json(
      { ok: false, verified: false, plan: currentPlan, error: 'Could not save the verified plan.' },
      { status: 500 }
    );
  }

  await supabaseAdmin.from('purchase_verifications').insert({
    user_id: user.id,
    provider: 'revenuecat',
    product_id: productId ?? config.productId ?? null,
    transaction_id: transactionId,
    entitlement: activeKey,
    verified: Boolean(activeKey),
    details: { platform, expiresAt: currentPeriodEnd },
  });

  return NextResponse.json({
    ok: true,
    verified: Boolean(activeKey),
    plan: verifiedPlan,
    status: verifiedStatus,
    currentPeriodEnd,
    purchasesEnabled: true,
    message: activeKey
      ? 'Purchase verified. Pro is active on your account.'
      : 'No active subscription was found for this account.',
  });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
