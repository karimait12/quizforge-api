import { supabaseAdmin } from '@/lib/supabase-admin';
import { createInAppNotifications } from '@/lib/in-app-notifications';
import { isExpoPushToken, sendExpoPush } from '@/lib/notifications';
import { getPreferences, isCategoryAllowed, type NotificationPreferences } from '@/lib/notification-preferences';
import { localizeAutomation, normalizeLanguage, AUTOMATION_COPY } from './automations/copy';
import { isQuietHoursAt, normalizeTimezone, startOfDayInTimezone } from './automations/timezone';

export const WELCOME_TITLE = AUTOMATION_COPY.welcome.en.title;
export const WELCOME_BODY = AUTOMATION_COPY.welcome.en.body;

export type AutomationClient = {
  from: (table: string) => any;
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

type AutomationProfile = { preferred_language?: string | null; timezone?: string | null } | null;

export type RunAutomationOptions = {
  client?: AutomationClient;
  /** Skip the in-app channel (welcome push triggered by token registration). */
  pushOnly?: boolean;
  sendPush?: typeof sendExpoPush;
  createInApp?: typeof createInAppNotifications;
  loadPreferences?: (userId: string) => Promise<NotificationPreferences>;
  loadProfile?: (userId: string) => Promise<AutomationProfile>;
  now?: Date;
};

/** Per-type cooldowns (seconds). Welcome is effectively once-per-user. */
export const AUTOMATION_COOLDOWNS_SECONDS: Record<string, number> = {
  welcome: 365 * 24 * 3600,
  daily_study_reminder: 20 * 3600,
  streak_protection: 20 * 3600,
  streak_reminder: 20 * 3600,
  inactivity_3d: 48 * 3600,
  inactivity_7d: 72 * 3600,
  srs_due_cards: 20 * 3600,
  weekly_summary: 6 * 24 * 3600,
  trial_ending: 20 * 3600,
  credits_low: 7 * 24 * 3600,
  credits_renewed: 20 * 3600,
  level_up: 3600,
  achievement_unlocked: 3600,
  generation_ready: 3600,
};

export const AUTOMATION_CATEGORIES: Record<string, string> = {
  welcome: 'system',
  daily_study_reminder: 'learning',
  streak_protection: 'learning',
  streak_reminder: 'learning',
  inactivity_3d: 'learning',
  inactivity_7d: 'learning',
  srs_due_cards: 'learning',
  weekly_summary: 'learning',
  trial_ending: 'system',
  credits_low: 'system',
  credits_renewed: 'system',
  level_up: 'achievements',
  achievement_unlocked: 'achievements',
  generation_ready: 'learning',
};

function logSkipped(key: string, reason: string, userId: string) {
  // No PII: automation key + skip reason + opaque user id only.
  console.warn('[automation] skipped', { key, reason, userId });
}

async function claimAutomationSend(
  client: AutomationClient,
  userId: string,
  key: string,
  cooldownSeconds: number,
  windowStartIso: string,
): Promise<'claimed' | 'cooldown' | 'daily_cap'> {
  const { data, error } = await client.rpc('claim_automation_send', {
    p_user_id: userId,
    p_key: key,
    p_cooldown_seconds: cooldownSeconds,
    p_window_start: windowStartIso,
  });
  if (error) throw new Error(error.message);
  return data === 'cooldown' || data === 'daily_cap' ? data : 'claimed';
}

async function releaseAutomationSend(client: AutomationClient, userId: string, key: string): Promise<void> {
  try {
    await client.rpc('release_automation_send', { p_user_id: userId, p_key: key });
  } catch (error) {
    console.warn('[automation] failed to release send claim', {
      key,
      userId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

async function recordDeliveries(
  client: AutomationClient,
  rows: Record<string, unknown>[],
  key: string,
  userId: string,
) {
  if (!rows.length) return;
  try {
    const { error } = await client.from('notification_deliveries').insert(rows);
    if (error) {
      console.warn('[automation] delivery log failed', { key, userId, message: error.message });
    }
  } catch (error) {
    console.warn('[automation] delivery log failed', {
      key,
      userId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Schedule an automation after the current response (Next.js `after`).
 * Used for event automations that must never block/fail the main request.
 */
export async function scheduleAutomation(
  key: string,
  userId: string,
  context?: Record<string, unknown>,
): Promise<void> {
  const task = () =>
    runAutomation(key, userId, context).catch((error) => {
      console.warn('[automation] scheduled run failed', {
        key,
        userId,
        message: error instanceof Error ? error.message : String(error),
      });
    });
  try {
    const mod = (await import('next/server')) as unknown as {
      after?: (task: () => Promise<unknown> | void) => void;
    };
    if (!mod.after) throw new Error('after() unavailable');
    mod.after(task);
  } catch {
    void task();
  }
}

export async function runAutomation(
  key: string,
  userId: string,
  context: Record<string, unknown> = {},
  options: RunAutomationOptions = {},
) {
  const client = options.client ?? (supabaseAdmin as unknown as AutomationClient);
  const sendPush = options.sendPush ?? sendExpoPush;
  const createInApp = options.createInApp ?? createInAppNotifications;
  const now = options.now ?? new Date();
  const loadPreferences =
    options.loadPreferences ?? ((uid: string) => getPreferences(uid, client));
  const loadProfile =
    options.loadProfile ??
    (async (uid: string): Promise<AutomationProfile> => {
      const { data } = await client
        .from('profiles')
        .select('preferred_language, timezone')
        .eq('id', uid)
        .maybeSingle();
      return data ?? null;
    });

  const { data: automation } = await client
    .from('notification_automations')
    .select('enabled, config')
    .eq('key', key)
    .maybeSingle();
  if (!automation?.enabled) {
    logSkipped(key, 'disabled', userId);
    return { skipped: true, reason: 'disabled' as const };
  }
  const cfg = (automation.config ?? {}) as Record<string, unknown>;

  const [prefs, profile] = await Promise.all([loadPreferences(userId), loadProfile(userId)]);
  const timezone = normalizeTimezone(profile?.timezone);
  const language = normalizeLanguage(prefs?.language ?? profile?.preferred_language);
  const category = AUTOMATION_CATEGORIES[key] ?? String(cfg.category ?? 'system');
  const promotional = category === 'promotions' || category === 'marketing';

  if (!isCategoryAllowed(prefs, category, promotional)) {
    logSkipped(key, 'preferences', userId);
    return { skipped: true, reason: 'preferences' as const };
  }
  if (isQuietHoursAt(now, timezone, prefs.quiet_hours_start, prefs.quiet_hours_end)) {
    logSkipped(key, 'quiet_hours', userId);
    return { skipped: true, reason: 'quiet_hours' as const };
  }

  const localized = localizeAutomation(key, language, context);
  const title = localized?.title ?? String(cfg.title ?? 'QuizForge');
  const body =
    localized?.body ??
    (key === 'achievement_unlocked'
      ? String(context?.label ?? cfg.body ?? 'You unlocked a new achievement.')
      : String(cfg.body ?? 'You have a new update.'));

  const pushAllowed = prefs.push_enabled !== false;
  const inAppAllowed = !options.pushOnly && prefs.in_app_enabled !== false;
  const cooldownSeconds = AUTOMATION_COOLDOWNS_SECONDS[key] ?? 20 * 3600;

  // Claim gates all channels for push-allowed sends (daily cap + cooldown,
  // atomic in Postgres). Push-disabled users still get the in-app row.
  let claimed = false;
  if (pushAllowed) {
    const windowStart = startOfDayInTimezone(now, timezone).toISOString();
    let claimResult: 'claimed' | 'cooldown' | 'daily_cap';
    try {
      claimResult = await claimAutomationSend(client, userId, key, cooldownSeconds, windowStart);
    } catch (error) {
      console.warn('[automation] send claim failed', {
        key,
        userId,
        message: error instanceof Error ? error.message : String(error),
      });
      return { skipped: true, reason: 'claim_failed' as const };
    }
    if (claimResult !== 'claimed') {
      logSkipped(key, claimResult, userId);
      return { skipped: true, reason: claimResult };
    }
    claimed = true;
  }

  // In-app channel (deduped by title within the cooldown window; welcome
  // dedupes against the canonical English row created by verify-otp).
  let inAppCreated = false;
  if (inAppAllowed) {
    const sinceIso =
      key === 'welcome'
        ? new Date(0).toISOString()
        : new Date(now.getTime() - cooldownSeconds * 1000).toISOString();
    const titlesToCheck = key === 'welcome' && title !== WELCOME_TITLE ? [WELCOME_TITLE, title] : [title];
    let alreadyInApp = false;
    for (const candidateTitle of titlesToCheck) {
      const { data: existing } = await client
        .from('in_app_notifications')
        .select('id')
        .eq('user_id', userId)
        .eq('title', candidateTitle)
        .gte('created_at', sinceIso)
        .limit(1)
        .maybeSingle();
      if (existing) {
        alreadyInApp = true;
        break;
      }
    }
    if (alreadyInApp) {
      logSkipped(key, 'already_sent_in_app', userId);
    } else {
      await createInApp({
        userIds: [userId],
        title,
        body,
        category,
        priority: 'normal',
        language,
      });
      inAppCreated = true;
      await recordDeliveries(client, [
        {
          campaign_id: null,
          user_id: userId,
          channel: 'in_app',
          status: 'sent',
          sent_at: now.toISOString(),
        },
      ], key, userId);
    }
  }

  if (!pushAllowed) {
    return inAppCreated ? { sent: true } : { skipped: true, reason: 'preferences' as const };
  }

  const { data: tokens } = await client.from('push_tokens').select('token').eq('user_id', userId);
  const tokenList = ((tokens ?? []) as { token?: string }[])
    .map((t) => String(t.token ?? '').trim())
    .filter(isExpoPushToken);
  if (!tokenList.length) {
    logSkipped(key, 'no_token', userId);
    if (claimed) await releaseAutomationSend(client, userId, key);
    return { skipped: true, reason: 'no_token' as const };
  }

  let result;
  try {
    result = await sendPush(tokenList, title, body, { url: '/(tabs)/home' });
  } catch (error) {
    if (claimed) await releaseAutomationSend(client, userId, key);
    console.warn('[automation] push send failed', {
      key,
      userId,
      message: error instanceof Error ? error.message : String(error),
    });
    return { skipped: true, reason: 'push_failed' as const };
  }

  const tickets = result.tickets ?? [];
  // NOTE: do not fall back to result.ok — Expo can return ok=true with
  // per-token error tickets (e.g. invalid token). Only an 'ok' ticket counts.
  const anyOk = tickets.some((ticket) => ticket.status === 'ok');
  await recordDeliveries(
    client,
    tokenList.map((token, index) => {
      const ticket = tickets[index];
      const sent = ticket?.status === 'ok';
      return {
        campaign_id: null,
        user_id: userId,
        push_token: token,
        channel: 'push',
        status: sent ? 'sent' : 'failed',
        provider_message_id: ticket?.id ?? null,
        error: sent
          ? null
          : ticket?.message ??
            result.errors?.map((e) => e.message).filter(Boolean).join('; ') ??
            'Expo rejected the notification',
        sent_at: sent ? new Date().toISOString() : null,
      };
    }),
    key,
    userId,
  );

  const staleTokens = tickets
    .map((ticket, index) => (ticket.details?.error === 'DeviceNotRegistered' ? tokenList[index] : null))
    .filter((token): token is string => Boolean(token));
  if (staleTokens.length) {
    try {
      await client.from('push_tokens').delete().in('token', staleTokens);
    } catch (error) {
      console.warn('[automation] stale token cleanup failed', {
        key,
        userId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (!anyOk) {
    if (claimed) await releaseAutomationSend(client, userId, key);
    console.warn('[automation] push not accepted; claim released', { key, userId });
    return { skipped: true, reason: 'push_failed' as const };
  }

  return { sent: true };
}
