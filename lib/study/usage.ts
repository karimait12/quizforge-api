import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { runAutomation } from '@/lib/automations';

export type CreditRpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
  from?: (table: string) => any;
};

export type CreditNotifyDeps = {
  client?: CreditRpcClient;
  schedule?: (task: () => Promise<unknown>) => void;
  sendAutomation?: (
    key: string,
    userId: string,
    context?: Record<string, unknown>,
  ) => Promise<unknown>;
};

function scheduleNotify(
  task: () => Promise<unknown>,
  schedule?: (task: () => Promise<unknown>) => void,
) {
  if (schedule) {
    schedule(task);
    return;
  }
  void (async () => {
    try {
      const mod = (await import('next/server')) as unknown as {
        after?: (task: () => Promise<unknown> | void) => void;
      };
      if (!mod.after) throw new Error('after() unavailable');
      mod.after(task);
    } catch {
      await task().catch(() => undefined);
    }
  })();
}

function defaultSendAutomation(
  deps: CreditNotifyDeps | undefined,
  key: string,
  userId: string,
  context?: Record<string, unknown>,
): Promise<unknown> {
  const send = deps?.sendAutomation ?? ((k: string, u: string, c?: Record<string, unknown>) => runAutomation(k, u, c));
  return send(key, userId, context);
}

function rpcError(error: { message: string; code?: string }): Error {
  if (error.message.includes('USAGE_LIMIT_REACHED')) return new UsageLimitError();
  if (error.message.includes('CONCURRENCY_LIMIT_REACHED')) {
    return new Error('Too many generations are running. Please wait a moment and try again.');
  }
  console.error('Generation allowance RPC failed', { code: error.code, message: error.message });
  return new Error('Could not verify your generation allowance. Please try again.');
}

function rpcScalarId(data: unknown): string {
  if (typeof data === 'string' && data) return data;
  if (data && typeof data === 'object' && 'id' in data && typeof (data as { id: unknown }).id === 'string') {
    return (data as { id: string }).id;
  }
  throw new Error('Could not verify your generation allowance. Please try again.');
}

export class UsageLimitError extends Error {
  constructor(message = 'Usage limit reached. Upgrade to premium for more generations.') {
    super(message);
    this.name = 'UsageLimitError';
  }
}

/**
 * Consume one generation credit for the current monthly period.
 * Keeps the existing product policy: free plans get a small monthly allowance.
 */
export async function consumeGenerationCredit(userId: string, quizId: string): Promise<void> {
  const { error } = await supabaseAdmin.rpc('consume_generation_credit', {
    p_user_id: userId,
    p_quiz_id: quizId,
  });
  if (!error) return;
  if (error.message.includes('USAGE_LIMIT_REACHED')) throw new UsageLimitError();

  console.error('Generation allowance could not be consumed', {
    code: error.code,
    message: error.message,
  });
  throw new Error('Could not verify your generation allowance. Please try again.');
}

/**
 * Reserve one generation credit BEFORE any paid AI call (migration 0016).
 * The charge is keyed by a unique per-request chargeKey (not by quiz), so
 * regenerations each consume their own credit. Returns the reservation id
 * to pass to finalizeGenerationCredit / refundGenerationCredit.
 * Throws UsageLimitError when the monthly allowance is exhausted.
 */
function monthStartIso(date = new Date()): string {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString();
}

async function hasUsagePeriod(
  client: CreditRpcClient,
  userId: string,
  periodStartIso: string,
  prior: boolean,
): Promise<boolean | null> {
  if (typeof client.from !== 'function') return null;
  try {
    let query = client.from('usage_credits').select('period_start').eq('user_id', userId);
    query = prior ? query.lt('period_start', periodStartIso) : query.eq('period_start', periodStartIso);
    const { data, error } = await query.limit(1).maybeSingle();
    if (error) return null;
    return Boolean(data);
  } catch {
    return null;
  }
}

export async function reserveGenerationCredit(
  userId: string,
  chargeKey: string = randomUUID(),
  client: CreditRpcClient = supabaseAdmin,
  deps: CreditNotifyDeps = {},
): Promise<string> {
  const periodStart = monthStartIso();
  const [hadCurrentPeriod, hadPriorPeriod] = await Promise.all([
    hasUsagePeriod(client, userId, periodStart, false),
    hasUsagePeriod(client, userId, periodStart, true),
  ]);

  const { data, error } = await client.rpc('reserve_generation_credit', {
    p_user_id: userId,
    p_charge_key: chargeKey,
  });
  if (error) throw rpcError(error);
  const chargeId = rpcScalarId(data);

  // First generation of a new monthly period for a returning user:
  // schedule the credits_renewed automation without blocking the caller.
  if (hadCurrentPeriod === false && hadPriorPeriod === true) {
    scheduleNotify(
      () => defaultSendAutomation(deps, 'credits_renewed', userId, {}),
      deps.schedule,
    );
  }
  return chargeId;
}

/**
 * After a credit is finalized, notify (non-blocking, via after-response
 * scheduling) when few credits remain. Never throws into the caller.
 */
export async function maybeNotifyCreditsLow(
  userId: string,
  deps: CreditNotifyDeps = {},
): Promise<void> {
  const client = deps.client ?? (supabaseAdmin as unknown as CreditRpcClient);
  if (typeof client.from !== 'function') return;
  try {
    const { data, error } = await client
      .from('usage_credits')
      .select('used_count, monthly_limit')
      .eq('user_id', userId)
      .eq('period_start', monthStartIso())
      .maybeSingle();
    if (error || !data) return;
    const remaining = Number(data.monthly_limit ?? 0) - Number(data.used_count ?? 0);
    if (remaining > 2) return;
    scheduleNotify(
      () => defaultSendAutomation(deps, 'credits_low', userId, { credits: remaining }),
      deps.schedule,
    );
  } catch (error) {
    console.warn('[credits] low-credit check failed', {
      userId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Mark a reservation finalized, optionally binding it to the created quiz. */
export async function finalizeGenerationCredit(
  chargeId: string,
  quizId?: string | null,
  client: CreditRpcClient = supabaseAdmin,
): Promise<boolean> {
  const { data, error } = await client.rpc('finalize_generation_credit', {
    p_charge_id: chargeId,
    p_quiz_id: quizId ?? null,
  });
  if (error) throw rpcError(error);
  return data === true;
}

/**
 * Refund a reservation (decrement the counter, mark refunded).
 * Best-effort: logs and returns false instead of throwing, so a refund
 * failure never masks the original generation error.
 */
export async function refundGenerationCredit(
  chargeId: string,
  client: CreditRpcClient = supabaseAdmin,
): Promise<boolean> {
  try {
    const { data, error } = await client.rpc('refund_generation_credit', { p_charge_id: chargeId });
    if (error) throw rpcError(error);
    return data === true;
  } catch (error) {
    console.warn('Generation credit refund failed', {
      chargeId,
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
