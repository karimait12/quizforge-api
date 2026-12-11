// Server-side source of truth for pricing / billing terms. The mobile app
// reads this through /api/billing/config and never hardcodes a price or policy.

import { supabaseAdmin } from '@/lib/supabase-admin';

export type BillingConfig = {
  productId: string;
  price: string;
  priceValue: number;
  currency: string;
  period: string;
  periodLabel: string;
  trialDays: number;
  freeCredits: number;
  proCredits: number;
  freeMaxQuestions: number;
  premiumMaxQuestions: number;
  freeFeatures: string[];
  proFeatures: string[];
  renewal: string;
  cancellation: string;
  refund: string;
  termsUrl: string;
  privacyUrl: string;
  supportEmail: string;
};

const FALLBACK: BillingConfig = {
  productId: '',
  price: '',
  priceValue: 0,
  currency: 'USD',
  period: 'month',
  periodLabel: 'per month',
  trialDays: 0,
  freeCredits: 10,
  proCredits: 100,
  freeMaxQuestions: 5,
  premiumMaxQuestions: 20,
  freeFeatures: [],
  proFeatures: [],
  renewal: '',
  cancellation: '',
  refund: '',
  termsUrl: 'https://quizforge.app/terms',
  privacyUrl: 'https://quizforge.app/privacy',
  supportEmail: 'support@quizforge.app',
};

function asNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
}

/** Reads the admin-editable `billing_terms` row, overlaid with env overrides. */
export async function getBillingConfig(): Promise<BillingConfig> {
  const { data } = await supabaseAdmin
    .from('platform_settings')
    .select('value')
    .eq('key', 'billing_terms')
    .maybeSingle();

  const stored = (data?.value ?? {}) as Record<string, unknown>;

  return {
    productId: asString(stored.productId ?? process.env.BILLING_PRODUCT_ID, FALLBACK.productId),
    price: asString(stored.price ?? process.env.BILLING_PRICE, FALLBACK.price),
    priceValue: asNumber(stored.priceValue ?? process.env.BILLING_PRICE_VALUE, asNumber(stored.price, 0)),
    currency: asString(stored.currency ?? process.env.BILLING_CURRENCY, FALLBACK.currency),
    period: asString(stored.period, FALLBACK.period),
    periodLabel: asString(stored.periodLabel, FALLBACK.periodLabel),
    trialDays: asNumber(stored.trialDays ?? process.env.BILLING_TRIAL_DAYS, FALLBACK.trialDays),
    freeCredits: asNumber(stored.freeCredits ?? process.env.AI_CREDITS_FREE, FALLBACK.freeCredits),
    proCredits: asNumber(stored.proCredits ?? process.env.AI_CREDITS_PREMIUM, FALLBACK.proCredits),
    freeMaxQuestions: asNumber(
      stored.freeMaxQuestions ?? process.env.MAX_QUESTIONS_FREE,
      FALLBACK.freeMaxQuestions
    ),
    premiumMaxQuestions: asNumber(
      stored.premiumMaxQuestions ?? process.env.MAX_QUESTIONS_PREMIUM,
      FALLBACK.premiumMaxQuestions
    ),
    freeFeatures: asStringList(stored.freeFeatures),
    proFeatures: asStringList(stored.proFeatures),
    renewal: asString(stored.renewal, FALLBACK.renewal),
    cancellation: asString(stored.cancellation, FALLBACK.cancellation),
    refund: asString(stored.refund, FALLBACK.refund),
    termsUrl: asString(stored.termsUrl ?? process.env.TERMS_URL, FALLBACK.termsUrl),
    privacyUrl: asString(stored.privacyUrl ?? process.env.PRIVACY_URL, FALLBACK.privacyUrl),
    supportEmail: asString(stored.supportEmail ?? process.env.SUPPORT_EMAIL, FALLBACK.supportEmail),
  };
}

/** True only when a server-side verifier is configured. */
export function purchasesVerifiable(): boolean {
  return Boolean(process.env.REVENUECAT_SECRET_API_KEY);
}
