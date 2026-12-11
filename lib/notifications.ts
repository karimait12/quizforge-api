import { supabaseAdmin } from '@/lib/supabase-admin';

export type AudienceFilter = {
  type:
    | 'all'
    | 'users'
    | 'new_users'
    | 'active_users'
    | 'inactive_users'
    | 'no_quiz'
    | 'unverified'
    | 'xp_level'
    | 'subscription'
    | 'inactive_streak'
    | 'inactive_days'
    | 'level_range'
    | 'language'
    | 'premium'
    | 'free';
  userIds?: string[];
  minLevel?: number;
  maxLevel?: number;
  plan?: string;
  inactiveDays?: number;
  language?: string;
  minStreak?: number;
  maxStreak?: number;
  hasQuiz?: boolean;
  custom?: Record<string, unknown>;
};

export async function countAudience(filter: AudienceFilter) {
  const ids = await resolveAudience(filter);
  return ids.length;
}

export async function resolveAudience(filter: AudienceFilter) {
  const { data: profiles, error: profilesError } = await supabaseAdmin
    .from('profiles')
    .select('*');
  if (profilesError) throw new Error(`Failed to load profiles: ${profilesError.message}`);

  const activeProfiles = (profiles ?? []).filter((profile: any) => !profile.status || profile.status === 'active');
  const ids = new Set(activeProfiles.map((profile: any) => profile.id));
// Load user stats, subscriptions, and quizzes in parallela
  const [{ data: stats }, { data: subscriptions }, { data: quizzes }] = await Promise.all([
    supabaseAdmin.from('user_stats').select('user_id, level, streak, updated_at'),
    supabaseAdmin.from('subscriptions').select('user_id, plan, status'),
    supabaseAdmin.from('quizzes').select('user_id'),
  ]);

  const statsMap = new Map((stats ?? []).map((item: any) => [item.user_id, item]));
  const subscriptionMap = new Map((subscriptions ?? []).map((item: any) => [item.user_id, item]));
  const quizUsers = new Set((quizzes ?? []).map((item: any) => item.user_id));

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const inactiveDays = filter.inactiveDays ?? 14;

  const result = activeProfiles.filter((profile: any) => {
    const stat = statsMap.get(profile.id);
    const subscription = subscriptionMap.get(profile.id);
    const lastActive = profile.last_active_at ?? stat?.updated_at;
    const lastActiveTime = lastActive ? new Date(lastActive).getTime() : 0;

    switch (filter.type) {
      case 'all':
        return true;
      case 'users':
        return (filter.userIds ?? []).includes(profile.id);
      case 'new_users':
        return new Date(profile.created_at).getTime() >= now - 7 * dayMs;
      case 'active_users':
        return lastActiveTime >= now - 7 * dayMs;
      case 'inactive_users':
        return !lastActiveTime || lastActiveTime < now - inactiveDays * dayMs;
      case 'no_quiz':
        return !quizUsers.has(profile.id);
      case 'unverified':
        return !profile.email_verified;
      case 'xp_level': {
        const level = stat?.level ?? 1;
        if (filter.minLevel && level < filter.minLevel) return false;
        if (filter.maxLevel && level > filter.maxLevel) return false;
        return true;
      }
      case 'subscription':
        return (subscription?.plan ?? 'free') === (filter.plan ?? 'free') && subscription?.status === 'active';
      case 'inactive_streak':
        return (stat?.streak ?? 0) <= (filter.inactiveDays ?? 3);
      case 'inactive_days':
        return !lastActiveTime || lastActiveTime < now - (filter.inactiveDays ?? 14) * dayMs;
      case 'level_range': {
        const level = stat?.level ?? 1;
        if (filter.minLevel && level < filter.minLevel) return false;
        if (filter.maxLevel && level > filter.maxLevel) return false;
        return true;
      }
      case 'language':
        return (profile as any).preferred_language === (filter.language ?? 'en');
      case 'premium':
        return (subscription?.plan ?? 'free') === 'premium' && subscription?.status === 'active';
      case 'free':
        return (subscription?.plan ?? 'free') === 'free';
      default:
        return ids.has(profile.id);
    }
  });

  return result.map((profile: any) => profile.id);
}

export type ExpoPushTicket = {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
};

export type PushSendResult = {
  tickets: ExpoPushTicket[];
  errors: Array<{ code?: string; message?: string }>;
  sentTokens: string[];
  invalidTokens: string[];
  ok: boolean;
};

export function isExpoPushToken(token: string) {
  return /^ExponentPushToken\[.+\]$/.test(token);
}

const PUSH_API = 'https://exp.host/--/api/v2/push/send';

export async function sendExpoPush(
  tokens: string[],
  title: string,
  body: string,
  data?: Record<string, unknown>,
  options?: { priority?: 'low' | 'normal' | 'high' | 'critical'; ttl?: number; expiration?: number; sound?: string; badge?: number; image?: string }
): Promise<PushSendResult> {
  const validTokens = tokens.filter(isExpoPushToken);
  const invalidTokens = tokens.filter((token) => !isExpoPushToken(token));
  const tickets: ExpoPushTicket[] = [];
  const errors: Array<{ code?: string; message?: string }> = [];
  const sentTokens: string[] = [];

  for (let i = 0; i < validTokens.length; i += 100) {
    const chunk = validTokens.slice(i, i + 100);
    try {
      const response = await fetch(PUSH_API, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          chunk.map((token) => ({
            to: token,
            title,
            body,
            data: { ...(data ?? {}), url: data?.url ?? data?.screen },
            sound: options?.sound ?? 'default',
            priority:
              options?.priority === 'critical' || options?.priority === 'high'
                ? 'high'
                : options?.priority === 'normal'
                  ? 'normal'
                  : 'default',
            channelId: 'default',
          }))
        ),
      });

      const json = await response.json().catch(() => ({}));
      if (Array.isArray(json?.errors)) errors.push(...json.errors);
      if (!response.ok) {
        errors.push({
          code: `HTTP_${response.status}`,
          message: json?.errors?.map((item: any) => item?.message).filter(Boolean).join('; ') || `Expo returned HTTP ${response.status}`,
        });
        // Tickets are missing for this chunk, so do not map these tokens by index.
        continue;
      }

      const chunkTickets = Array.isArray(json?.data) ? (json.data as ExpoPushTicket[]) : [];
      tickets.push(...chunkTickets);
      sentTokens.push(...chunk);
    } catch (error) {
      errors.push({
        code: 'NETWORK_ERROR',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    tickets,
    errors,
    sentTokens,
    invalidTokens,
    ok: errors.length === 0 && tickets.length > 0,
  };
}

export type PushReceipt = {
  status: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
};

// Receipts are available after Expo hands the message to FCM/APNs. Check them
// ~15 minutes after sending; they are cleared after 24 hours.
export async function getPushReceipts(
  ids: string[]
): Promise<{ receipts: Record<string, PushReceipt>; errors: Array<{ code?: string; message?: string }> }> {
  const receipts: Record<string, PushReceipt> = {};
  const errors: Array<{ code?: string; message?: string }> = [];

  for (let i = 0; i < ids.length; i += 1000) {
    try {
      const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ids.slice(i, i + 1000) }),
      });
      const json = await response.json().catch(() => ({}));
      if (Array.isArray(json?.errors)) errors.push(...json.errors);
      if (!response.ok) {
        errors.push({ code: `HTTP_${response.status}`, message: `Receipt request failed: ${response.status}` });
        continue;
      }
      Object.assign(receipts, json?.data ?? {});
    } catch (error) {
      errors.push({
        code: 'NETWORK_ERROR',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { receipts, errors };
}
