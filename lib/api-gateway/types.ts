import type { NextRequest } from 'next/server';
import type { ZodTypeAny } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export type AuthMode = 'public' | 'optional' | 'required';
export type CachePolicy = 'no-store' | 'public';

/** Only plans that actually exist in the server-side `subscriptions` table. */
export type SubscriptionPlan = 'free' | 'premium';

export interface RateLimitPolicy {
  /** Bucket name. Gateway buckets are prefixed `gw:` to avoid double-counting
   * with the per-route `checkRateLimit` calls that already exist. */
  bucket: string;
  limit: number;
  windowSeconds?: number;
}

export interface GatewayPolicy {
  auth: AuthMode;
  methods?: HttpMethod[];
  bodySchema?: ZodTypeAny;
  querySchema?: ZodTypeAny;
  maxBodyBytes?: number;
  requiredHeaders?: string[];
  rateLimit?: RateLimitPolicy;
  /** Read from `profiles.role` via the caller's RLS-scoped client. */
  roles?: string[];
  /** Server-side `subscriptions` check; never trusts a client-supplied plan. */
  requirePremium?: boolean;
  /** Read-only quota preflight. The existing atomic reserve RPC stays authoritative. */
  quotaPreflight?: boolean;
  cache?: CachePolicy;
  cacheMaxAge?: number;
}

export interface AuthContext {
  userId: string;
  email?: string;
  /** Never log or attach this to Sentry/monitoring payloads. */
  token: string;
  client: SupabaseClient;
}

export interface SubscriptionSnapshot {
  plan: SubscriptionPlan;
  status: string;
  isPremium: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  usage: {
    monthlyLimit: number;
    usedCount: number;
    remaining: number;
    periodStart: string | null;
    periodEnd: string | null;
  } | null;
}

export interface RateLimitSnapshot {
  bucket: string;
  limit: number;
  resetAt: number;
  retryAfter: number;
}

export interface GatewayContext {
  requestId: string;
  method: string;
  path: string;
  startedAt: number;
  auth: AuthContext | null;
  ip: string | null;
  /** Per-request memo so authorization + quota checks share one query set. */
  subscription?: SubscriptionSnapshot | null;
  /** In-flight memo: concurrent checks in one request await the same query. */
  subscriptionPromise?: Promise<SubscriptionSnapshot | null> | null;
  rateLimit?: RateLimitSnapshot | null;
}

export type GatewayHandler<T> = (
  req: NextRequest,
  ctx: GatewayContext,
  routeContext?: unknown,
) => Promise<T> | T;

export interface GatewayEnvelope<T> {
  success: true;
  data: T;
  meta: { requestId: string } & Record<string, unknown>;
}

export interface GatewayErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    [key: string]: unknown;
  };
  meta: { requestId: string } & Record<string, unknown>;
}
