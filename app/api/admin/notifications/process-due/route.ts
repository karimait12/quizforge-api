import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { sendCampaign, rescheduleRecurring } from '@/lib/notification-campaigns';
import { getNotificationControls } from '@/lib/notification-settings';
import { runAutomation, AUTOMATION_CATEGORIES } from '@/lib/automations';
import { normalizeTimezone, isQuietHoursAt } from '@/lib/automations/timezone';
import { isCategoryAllowed } from '@/lib/notification-preferences';
import { withSentryPerformanceSpan, withDbTiming } from '@/lib/sentry-performance';

function isAuthorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = Buffer.from(req.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  const span = withSentryPerformanceSpan('process-due.endpoint', startedAt);
  if (!isAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const controls = await getNotificationControls();
  if (!controls.globalEnabled || controls.pauseScheduled) {
    span?.setStatus({ code: 1 }); 
    return NextResponse.json({ processed: 0, skipped: 'paused_or_disabled' });
  }

  const now = new Date().toISOString();

  // Pagination: process campaigns in batches of 50 to avoid query limits and memory issues
  const PAGE_SIZE = 50;
  let offset = 0;
  let allCampaigns: any[] = [];
  let totalProcessed = 0;
  let allResults: Array<{ id: string; status: string; stats?: unknown; error?: string }> = [];

  do {
    const { data: campaigns, error, count } = await supabaseAdmin
      .from('notification_campaigns')
      .select('id, recurrence', { count: 'exact' })
      .eq('status', 'scheduled')
      .eq('paused', false)
      .lte('scheduled_at', now)
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      span?.setStatus({ code: 2, message: error.message });
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!campaigns || campaigns.length === 0) break;

    allCampaigns = allCampaigns.concat(campaigns);
    totalProcessed += (count ?? campaigns.length);

    const results: Array<{ id: string; status: string; stats?: unknown; error?: string }> = [];
    for (const campaign of campaigns) {
      const campaignSpan = withSentryPerformanceSpan(`campaign.${campaign.id}`, Date.now());
      try {
        const stats = await sendCampaign(campaign.id);
        results.push({ id: campaign.id, status: 'sent', stats });
        if (campaign.recurrence) {
          await rescheduleRecurring(campaign.id);
        }
        campaignSpan?.setStatus({ code: 1 }); 
      } catch (error: any) {
        results.push({ id: campaign.id, status: 'failed', error: error?.message ?? 'Unknown error' });
        campaignSpan?.setStatus({ code: 2, message: error?.message ?? 'Unknown error' });
      }
    }
    allResults = allResults.concat(results);
    offset += PAGE_SIZE;
  } while (offset < (totalProcessed ?? 0));

  // Time-based automations (budget-bounded; claims make re-runs idempotent)
  let automations: AutomationSummary | null = null;
  try {
    const autoSpan = withSentryPerformanceSpan('automations.process', Date.now());
    automations = await processAutomations(startedAt);
    autoSpan?.setStatus({ code: 1 }); 
  } catch (error) {
    console.warn('[process-due] automations failed', {
      message: error instanceof Error ? error.message : String(error),
    });
  }

  span?.setStatus({ code: 1 }); 

  return NextResponse.json({ processed: totalProcessed, results: allResults, automations });
}

export function GET(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ ok: true, endpoint: 'process-due' });
}

const TIME_BASED_AUTOMATIONS = [
  'daily_study_reminder',
  'streak_protection',
  'inactivity_3d',
  'inactivity_7d',
  'srs_due_cards',
  'weekly_summary',
  'trial_ending',
] as const;

const AUTOMATION_BATCH_SIZE = 100;
/** Keep total runtime well inside cron-job.org's 30s limit / function timeout. */
const AUTOMATION_BUDGET_MS = 20_000;

type AutomationSummary = {
  processed: number;
  sent: number;
  skipped: number;
  byKey: Record<string, { processed: number; sent: number; skipped: number }>;
};

async function automationContext(
  key: string,
  userId: string,
): Promise<Record<string, unknown>> {
  try {
    if (key === 'weekly_summary') {
      const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
      const { data } = await supabaseAdmin
        .from('quiz_attempts')
        .select('score')
        .eq('user_id', userId)
        .gte('completed_at', since);
      const rows = data ?? [];
      const avg = rows.length
        ? Math.round(rows.reduce((sum: number, row: { score?: number }) => sum + (row.score ?? 0), 0) / rows.length)
        : 0;
      return { quizzes: rows.length, score: avg };
    }
    if (key === 'srs_due_cards') {
      const { count } = await supabaseAdmin
        .from('srs_cards')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .lte('due_at', new Date().toISOString());
      return { count: count ?? 0 };
    }
    if (key === 'trial_ending') {
      const { data } = await supabaseAdmin
        .from('subscriptions')
        .select('current_period_end')
        .eq('user_id', userId)
        .eq('status', 'trialing')
        .order('current_period_end', { ascending: true })
        .limit(1)
        .maybeSingle();
      const endMs = data?.current_period_end ? new Date(data.current_period_end).getTime() : Date.now();
      return { days: Math.max(1, Math.ceil((endMs - Date.now()) / 86_400_000)) };
    }
  } catch (error) {
    console.warn('[process-due] automation context failed', {
      key,
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return {};
}

async function processAutomations(startedAt: number): Promise<AutomationSummary> {
  const summary: AutomationSummary = { processed: 0, sent: 0, skipped: 0, byKey: {} };
  const deadline = startedAt + AUTOMATION_BUDGET_MS;

  const { data: rows, error } = await supabaseAdmin
    .from('notification_automations')
    .select('key, enabled')
    .in('key', [...TIME_BASED_AUTOMATIONS]);
  if (error) {
    console.warn('[process-due] automation config load failed', { message: error.message });
    return summary;
  }
  const enabled = new Set((rows ?? []).filter((row) => row.enabled).map((row) => row.key));

  // Batch load all candidate user IDs across enabled automations
  const candidateSets = new Map<string, Set<string>>();
  for (const key of TIME_BASED_AUTOMATIONS) {
    if (!enabled.has(key)) continue;
    if (Date.now() > deadline) {
      console.warn('[process-due] automation time budget exceeded', { key });
      break;
    }

    const { data: candidates, error: candidateError } = await supabaseAdmin.rpc(
      'automation_candidates',
      { p_key: key, p_limit: AUTOMATION_BATCH_SIZE },
    );
    if (candidateError) {
      console.warn('[process-due] candidate query failed', { key, message: candidateError.message });
      continue;
    }
    candidateSets.set(key, new Set((candidates ?? []) as string));
  }

  // Collect all unique user IDs for batch loading
  const allUserIds = Array.from(
    new Set(Array.from(candidateSets.values()).flatMap((set) => Array.from(set))),
  );

  // Batch load profiles for all candidate users
  const { data: profiles, error: profilesError } = await supabaseAdmin
    .from('profiles')
    .select('id, preferred_language, timezone, last_active_at, created_at')
    .in('id', allUserIds.length ? allUserIds : []);
  const profileMap = new Map(
    (profiles ?? []).map((p: any) => [p.id, p])
  );

  // Batch load stats for all candidate users
  const { data: stats, error: statsError } = await supabaseAdmin
    .from('user_stats')
    .select('user_id, level, streak, updated_at')
    .in('user_id', allUserIds.length ? allUserIds : []);
  const statsMap = new Map(
    (stats ?? []).map((s: any) => [s.user_id, s])
  );

  // Batch load subscriptions for all candidate users
  const { data: subscriptions, error: subscriptionsError } = await supabaseAdmin
    .from('subscriptions')
    .select('user_id, plan, status')
    .in('user_id', allUserIds.length ? allUserIds : []);
  const subscriptionMap = new Map(
    (subscriptions ?? []).map((s: any) => [s.user_id, s])
  );

  // Batch load push tokens for all candidate users
  const { data: pushTokens, error: pushTokensError } = await supabaseAdmin
    .from('push_tokens')
    .select('user_id, token')
    .in('user_id', allUserIds.length ? allUserIds : []);
  const pushTokenMap = new Map(
    (pushTokens ?? []).map((pt: any) => [pt.user_id, pt.token])
  );

  // Batch load notification preferences for all candidate users
  const { data: preferences, error: preferencesError } = await supabaseAdmin
    .from('notification_preferences')
    .select('*')
    .in('user_id', allUserIds.length ? allUserIds : []);
  const preferenceMap = new Map(
    (preferences ?? []).map((p: any) => [p.user_id, p])
  );

  for (const key of TIME_BASED_AUTOMATIONS) {
    if (!enabled.has(key)) continue;
    if (Date.now() > deadline) {
      console.warn('[process-due] automation time budget exceeded', { key });
      break;
    }

    const candidates = candidateSets.get(key) ?? new Set();
    const perKey = { processed: 0, sent: 0, skipped: 0 };
    summary.byKey[key] = perKey;
    for (const userId of [...candidates]) {
      if (Date.now() > deadline) {
        console.warn('[process-due] automation time budget exceeded', { key });
        break;
      }
      perKey.processed += 1;
      summary.processed += 1;
      try {
        const profile = profileMap.get(userId);
        const stat = statsMap.get(userId);
        const subscription = subscriptionMap.get(userId);
        const pushToken = pushTokenMap.get(userId);
        const prefs = preferenceMap.get(userId);

        // Use batched profile data for automation context
        const timezone = profile?.timezone ? normalizeTimezone(profile.timezone) : undefined;
        const language = profile?.preferred_language ?? (prefs?.language ?? 'en');

        // Build minimal context from batched data
        const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
        const context: Record<string, unknown> = {};

        if (key === 'weekly_summary') {
          const { data: quizData } = await supabaseAdmin
            .from('quiz_attempts')
            .select('score')
            .eq('user_id', userId)
            .gte('completed_at', since);
          const rows = quizData ?? [];
          context.quizzes = rows.length;
          context.avgScore = rows.length
            ? Math.round(rows.reduce((sum: number, row: { score?: number }) => sum + (row.score ?? 0), 0) / rows.length)
            : 0;
        } else if (key === 'srs_due_cards') {
          const { count } = await supabaseAdmin
            .from('srs_cards')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .lte('due_at', new Date().toISOString());
          context.cardCount = count ?? 0;
        } else if (key === 'trial_ending') {
          const { data: subData } = await supabaseAdmin
            .from('subscriptions')
            .select('current_period_end')
            .eq('user_id', userId)
            .eq('status', 'trialing')
            .order('current_period_end', { ascending: true })
            .limit(1)
            .maybeSingle();
          context.days = subData ? Math.max(1, Math.ceil((new Date(subData.current_period_end).getTime() - Date.now()) / 86_400_000)) : 1;
        }

        // Check preferences from batched data
        const category = AUTOMATION_CATEGORIES[key] ?? 'system';
        const promotional = category === 'promotions' || category === 'marketing';

        if (prefs && !isCategoryAllowed(prefs as any, category, promotional)) {
          perKey.skipped += 1;
          summary.skipped += 1;
          continue;
        }

        // Check quiet hours using batched profile data
        const now = new Date();
        if (profile && prefs && isQuietHoursAt(now, timezone, prefs.quiet_hours_start, prefs.quiet_hours_end)) {
          perKey.skipped += 1;
          summary.skipped += 1;
          continue;
        }

        // Run the automation with the context built from batched data
        const result = await runAutomation(key, userId, context);
        if ('sent' in result && result.sent) {
          perKey.sent += 1;
          summary.sent += 1;
        } else {
          perKey.skipped += 1;
          summary.skipped += 1;
        }
      } catch (error) {
        perKey.skipped += 1;
        summary.skipped += 1;
        console.warn('[process-due] automation user failed', {
          key,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  console.log('[process-due] automations summary', {
    processed: summary.processed,
    sent: summary.sent,
    skipped: summary.skipped,
  });
  return summary;
}