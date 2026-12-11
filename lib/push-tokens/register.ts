import { supabaseAdmin } from '@/lib/supabase-admin';
import { runAutomation, type AutomationClient } from '@/lib/automations';
import { normalizeTimezone } from '@/lib/automations/timezone';

export type PushTokenClient = {
  from: (table: string) => any;
};

export type RegisterPushTokenResult =
  | { ok: true; firstToken: boolean }
  | { ok: false; error: string };

export type RegisterPushTokenDeps = {
  client?: PushTokenClient;
  /** Welcome sender invoked after a first-token upsert. Defaults to
   *  runAutomation('welcome', userId, pushOnly). Must not throw. */
  sendWelcome?: (userId: string) => Promise<unknown>;
};

/**
 * Upserts a push token for the authenticated user and, when this is the
 * user's first token, triggers the welcome push (exactly-once enforced by
 * runAutomation's claim). A welcome failure is logged and swallowed so it
 * can never break token registration.
 */
export async function registerPushTokenForUser(
  params: { userId: string; token: string; platform: string; provider: string; timezone?: string },
  deps: RegisterPushTokenDeps = {},
): Promise<RegisterPushTokenResult> {
  const client = deps.client ?? (supabaseAdmin as unknown as PushTokenClient);
  const sendWelcome =
    deps.sendWelcome ??
    ((userId: string) =>
      // Full mode: creates the in-app welcome if missing (Google signups
      // never pass through verify-otp) and dedupes by title when the email
      // OTP path already created it; push is claim-guarded to exactly once.
      runAutomation('welcome', userId, undefined, {
        client: client as unknown as AutomationClient,
      }));

  const { data: existing, error: existingError } = await client
    .from('push_tokens')
    .select('token')
    .eq('user_id', params.userId);
  if (existingError) return { ok: false, error: existingError.message };

  const isFirstToken = !existing || existing.length === 0;

  const { error } = await client.from('push_tokens').upsert(
    {
      user_id: params.userId,
      token: params.token,
      platform: params.platform,
      provider: params.provider,
      updated_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
    },
    { onConflict: 'token' },
  );
  if (error) return { ok: false, error: error.message };

  // Persist the device timezone (best effort; never blocks registration).
  if (params.timezone) {
    try {
      const timezone = normalizeTimezone(params.timezone);
      const { error: tzError } = await client
        .from('profiles')
        .update({ timezone })
        .eq('id', params.userId);
      if (tzError) {
        console.warn('[push-tokens] timezone update failed', {
          userId: params.userId,
          message: tzError.message,
        });
      }
    } catch (tzError) {
      console.warn('[push-tokens] timezone update failed', {
        userId: params.userId,
        message: tzError instanceof Error ? tzError.message : String(tzError),
      });
    }
  }

  if (isFirstToken) {
    try {
      await sendWelcome(params.userId);
    } catch (welcomeError) {
      console.warn('[push-tokens] welcome automation failed', {
        userId: params.userId,
        message: welcomeError instanceof Error ? welcomeError.message : String(welcomeError),
      });
    }
  }

  return { ok: true, firstToken: isFirstToken };
}
