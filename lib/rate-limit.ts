import { supabaseAdmin } from '@/lib/supabase-admin';

export type RateLimitClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

/**
 * Per-user rate limit backed by Postgres (`hit_rate_limit`, migration 0017).
 *
 * Choice of store: serverless function instances do not share memory, so an
 * in-process counter would reset on every cold start and multiply limits by
 * instance count. Supabase/Postgres is already the shared system of record,
 * and the atomic upsert RPC cannot overshoot the limit under concurrency.
 * (An external store such as Upstash Redis would be the alternative if this
 * ever needs sub-millisecond checks or sliding windows.)
 *
 * Fail-open on RPC errors: the limiter is a second layer behind mandatory
 * authentication and (for transcribe) credit reservation. A limiter outage
 * (e.g. migration not yet applied) logs a warning and allows the request
 * rather than hard-breaking paid features; apply migration 0017 promptly.
 */
export async function checkRateLimit(
  userId: string,
  bucket: string,
  limit: number,
  windowSeconds = 3600,
  client: RateLimitClient = supabaseAdmin,
): Promise<boolean> {
  try {
    const { data, error } = await client.rpc('hit_rate_limit', {
      p_user_id: userId,
      p_bucket: bucket,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) throw new Error(error.message);
    return data === true;
  } catch (error) {
    console.warn('Rate limit check failed; allowing request', {
      bucket,
      message: error instanceof Error ? error.message : String(error),
    });
    return true;
  }
}
