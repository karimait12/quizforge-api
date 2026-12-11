import { supabaseAdmin } from '@/lib/supabase-admin';
import { writeAuditLog } from '@/lib/audit';
import {
  getPushReceipts,
  isExpoPushToken,
  resolveAudience,
  sendExpoPush,
  type AudienceFilter,
} from '@/lib/notifications';
import { getPreferences, isCategoryAllowed, inQuietHours, type NotificationPreferences } from '@/lib/notification-preferences';
import { createInAppNotifications } from '@/lib/in-app-notifications';
import { getNotificationControls } from '@/lib/notification-settings';

const EMPTY_UUID = '00000000-0000-0000-0000-000000000000';

export async function sendCampaign(campaignId: string) {
  try {
    const controls = await getNotificationControls();
    if (!controls.globalEnabled) throw new Error('Global notifications are disabled');

  const { data: campaign, error } = await supabaseAdmin
    .from('notification_campaigns')
    .select('*')
    .eq('id', campaignId)
    .single();

  if (error || !campaign) throw new Error(error?.message ?? 'Campaign not found');
  if (campaign.paused) throw new Error('Campaign is paused');
  if (!['draft', 'scheduled', 'failed'].includes(campaign.status)) {
    throw new Error(`Campaign status '${campaign.status}' cannot be sent`);
  }
  // Idempotency: prevent duplicate sends
  if (campaign.status === 'sent') return campaign.stats ?? {};

  await supabaseAdmin.from('notification_campaigns').update({ status: 'sending' }).eq('id', campaignId);

  const userIds = await resolveAudience(campaign.audience as AudienceFilter);

  // Audience size tracking
  await supabaseAdmin.from('notification_campaigns').update({ estimated_audience: userIds.length }).eq('id', campaignId);

  const category = campaign.category ?? 'general';
  const priority = campaign.priority ?? 'normal';
  const language = campaign.language ?? 'en';
  const isPromotional = category === 'promotions' || category === 'marketing';

  // Batch fetch preferences to avoid N+1 queries
  const { data: preferenceData } = await supabaseAdmin
    .from('notification_preferences')
    .select('*')
    .in('user_id', userIds.length ? userIds : []);
  const preferenceMap = new Map<string, NotificationPreferences>(
    ((preferenceData ?? []) as NotificationPreferences[]).map((item) => [item.user_id, item]),
  );

  // Filter users by preferences using batched preference data
  const eligibleUserIds: string[] = [];
  for (const uid of userIds) {
    const prefs = preferenceMap.get(uid);
    if (!prefs) continue;
    if (!isCategoryAllowed(prefs as any, category, isPromotional)) continue;
    if (inQuietHours(prefs as any) && priority !== 'critical') continue;
    eligibleUserIds.push(uid);
  }

  // Emergency/maintenance modes override
  if (controls.emergencyMode?.enabled) {
    // emergency mode forces critical announcement; keep as is
  }

  const { data: tokens } = await supabaseAdmin
    .from('push_tokens')
    .select('user_id, token')
    .in('user_id', eligibleUserIds.length ? eligibleUserIds : [EMPTY_UUID]);

  const recipients: Array<{ userId: string; token: string }> = [];
  const invalidTokens: string[] = [];
  const usersWithToken = new Set<string>();
  for (const item of (tokens ?? []) as Array<{ user_id: string; token: string }>) {
    const trimmed = String(item.token ?? '').trim();
    if (!isExpoPushToken(trimmed)) {
      invalidTokens.push(trimmed);
      continue;
    }
    recipients.push({ userId: item.user_id, token: trimmed });
    usersWithToken.add(item.user_id);
  }

  const finish = async (status: string, stats: Record<string, unknown>) => {
    await supabaseAdmin
      .from('notification_campaigns')
      .update({ status, stats, sent_at: new Date().toISOString() })
      .eq('id', campaignId);
    await writeAuditLog('notification.send', 'notification_campaign', campaignId, stats);
    return stats;
  };

  const channel = campaign.notification_type;

  // In-app notifications: create for all eligible users regardless of push tokens
  if (channel === 'in_app' || channel === 'push') {
    // Only create in-app if in_app_enabled users; create for eligible
    const inAppUsers = eligibleUserIds.filter((uid) => {
      const prefs = preferenceMap.get(uid);
      return prefs?.in_app_enabled !== false;
    });
    try {
      await createInAppNotifications({
        userIds: inAppUsers,
        campaignId,
        title: campaign.title,
        body: campaign.body,
        imageUrl: campaign.image_url,
        deepLink: campaign.deep_link,
        actionButtons: campaign.action_buttons ?? [],
        category,
        priority,
        language,
        expiresAt: campaign.expires_at,
      });
    } catch (e) {
      // continue
    }
  }

  if (channel === 'push' && recipients.length === 0 && eligibleUserIds.length > 0) {
    // no tokens; still may have in-app. Mark sent if in_app created? We'll handle below.
  }

  if (channel === 'push' && recipients.length === 0 && eligibleUserIds.length === 0) {
    return finish('failed', {
      recipients: userIds.length,
      eligible: 0,
      sent: 0,
      failed: 0,
      error: 'Audience resolved to 0 eligible users',
    });
  }

  let result: any = { tickets: [], errors: [], sentTokens: [], invalidTokens: [], ok: true };
  if (channel === 'push' && recipients.length > 0) {
    result = await sendExpoPush(
      recipients.map((item) => item.token),
      campaign.title,
      campaign.body,
      campaign.deep_link ? { url: campaign.deep_link, screen: campaign.deep_link } : undefined,
      { priority: priority as any, image: campaign.image_url ?? undefined }
    );
  }

  // Tickets returned in same order as tokens submitted.
  const deliveries = channel === 'push'
    ? result.tickets.map((ticket: any, index: number) => {
        const recipient = recipients[index];
        const sent = ticket?.status === 'ok';
        return {
          campaign_id: campaignId,
          user_id: recipient?.userId ?? EMPTY_UUID,
          push_token: recipient?.token ?? null,
          channel: 'push',
          status: sent ? 'sent' : 'failed',
          provider_message_id: ticket?.id ?? null,
          error: sent
            ? null
            : ticket?.message ??
              (result.errors.map((item: any) => item.message).filter(Boolean).join('; ') ||
                'Expo rejected the notification'),
          sent_at: sent ? new Date().toISOString() : null,
        };
      })
    : [];

  // Insert in_app delivery records
  if (channel === 'in_app') {
    const inAppDeliveries = eligibleUserIds.map((uid) => ({
      campaign_id: campaignId,
      user_id: uid,
      channel: 'in_app',
      status: 'sent',
      sent_at: new Date().toISOString(),
    }));
    if (inAppDeliveries.length) {
      await supabaseAdmin.from('notification_deliveries').insert(inAppDeliveries);
    }
  }

  const staleTokens = result.tickets
    .map((ticket: any, index: number) => (ticket?.details?.error === 'DeviceNotRegistered' ? recipients[index]?.token : null))
    .filter((token: any): token is string => Boolean(token));
  if (staleTokens.length) {
    await supabaseAdmin.from('push_tokens').delete().in('token', staleTokens);
  }

  let deliveryInsertError: string | null = null;
  if (deliveries.length) {
    const { error: insertError } = await supabaseAdmin.from('notification_deliveries').insert(deliveries);
    deliveryInsertError = insertError?.message ?? null;
  }

  const sent = deliveries.filter((item: any) => item.status === 'sent').length + (channel === 'in_app' ? eligibleUserIds.length : 0);
  const failed = deliveries.filter((item: any) => item.status === 'failed').length;
  const stats = {
    recipients: userIds.length,
    eligible: eligibleUserIds.length,
    tokens: recipients.length,
    sent,
    failed,
    opened: 0,
    clicked: 0,
    invalidTokens: invalidTokens.length + (result.invalidTokens?.length ?? 0),
    noTokens: Math.max(0, eligibleUserIds.length - usersWithToken.size),
    providerErrors: (result.errors ?? []).slice(0, 5),
    error: deliveryInsertError
      ?? (invalidTokens.length ? `Invalid Expo push token format: ${invalidTokens.slice(0, 3).join(', ')}` : null)
      ?? ((result.errors ?? []).length ? (result.errors as any[]).map((e: any) => e?.message).filter(Boolean).join('; ') : null)
      ?? (channel === 'push' && sent === 0 && deliveries.length > 0 ? 'Expo rejected all notifications' : null)
      ?? (channel === 'push' && recipients.length === 0 && invalidTokens.length === 0 ? 'No valid push tokens for eligible users' : null),
  };

  const finalStatus = channel === 'push'
    ? (sent === 0 ? 'failed' : 'sent')
    : (eligibleUserIds.length > 0 ? 'sent' : 'failed');
  await finish(finalStatus, stats);
  return stats;
  } catch (error: any) {
    try {
      await supabaseAdmin.from('notification_campaigns').update({ status: 'failed', stats: { error: error?.message ?? String(error) } }).eq('id', campaignId);
    } catch {}
    throw error;
  }
}

export async function checkCampaignReceipts(campaignId: string) {
  const { data: deliveries } = await supabaseAdmin
    .from('notification_deliveries')
    .select('id, push_token, provider_message_id')
    .eq('campaign_id', campaignId)
    .eq('status', 'sent')
    .eq('channel', 'push')
    .not('provider_message_id', 'is', null);

  const ids = (deliveries ?? []).map((item: any) => item.provider_message_id).filter(Boolean);
  if (!ids.length) return { checked: 0, failed: 0 };

  const { receipts, errors } = await getPushReceipts(ids);
  const failedIds: string[] = [];
  const staleTokens: string[] = [];

  for (const delivery of (deliveries ?? []) as Array<{ id: string; push_token: string | null; provider_message_id: string }>) {
    const receipt = receipts[delivery.provider_message_id];
    if (receipt?.status !== 'error') continue;
    failedIds.push(delivery.id);
    if (receipt.details?.error === 'DeviceNotRegistered' && delivery.push_token) {
      staleTokens.push(delivery.push_token);
    }
  }

  if (failedIds.length) {
    const byId = new Map((deliveries ?? []).map((item: any) => [item.id, receipts[item.provider_message_id]]));
    for (const id of failedIds) {
      const receipt: any = byId.get(id);
      await supabaseAdmin
        .from('notification_deliveries')
        .update({
          status: 'failed',
          receipt_status: 'error',
          error: receipt?.message ?? receipt?.details?.error ?? 'Push receipt reported an error',
        })
        .eq('id', id);
    }
  } else {
    // mark receipts ok
    for (const d of deliveries ?? []) {
      await supabaseAdmin.from('notification_deliveries').update({ receipt_status: 'ok' }).eq('id', d.id);
    }
  }
  if (staleTokens.length) {
    await supabaseAdmin.from('push_tokens').delete().in('token', staleTokens);
  }

  const { data: campaign } = await supabaseAdmin
    .from('notification_campaigns')
    .select('stats')
    .eq('id', campaignId)
    .single();
  await supabaseAdmin
    .from('notification_campaigns')
    .update({
      stats: {
        ...(campaign?.stats ?? {}),
        receiptFailed: failedIds.length,
        receiptErrors: errors.slice(0, 5),
      },
    })
    .eq('id', campaignId);

  return { checked: ids.length, failed: failedIds.length, errors: errors.length };
}

export async function retryFailedDeliveries(campaignId: string) {
  const { data: deliveries } = await supabaseAdmin
    .from('notification_deliveries')
    .select('user_id, push_token')
    .eq('campaign_id', campaignId)
    .eq('status', 'failed')
    .eq('channel', 'push')
    .not('push_token', 'is', null);

  const tokens = (deliveries ?? []).map((d: any) => d.push_token).filter(Boolean);
  if (!tokens.length) return { retried: 0 };

  const { data: campaign } = await supabaseAdmin.from('notification_campaigns').select('title,body,deep_link,image_url,priority').eq('id', campaignId).single();
  if (!campaign) return { retried: 0 };
  const result = await sendExpoPush(tokens, campaign.title, campaign.body, campaign.deep_link ? { url: campaign.deep_link } : undefined, { priority: campaign.priority ?? 'normal', image: campaign.image_url ?? undefined });

  // update deliveries
  for (let i = 0; i < (result.tickets ?? []).length; i++) {
    const ticket = result.tickets[i];
    const token = tokens[i];
    const sent = ticket?.status === 'ok';
    await supabaseAdmin
      .from('notification_deliveries')
      .update({
        status: sent ? 'sent' : 'failed',
        provider_message_id: ticket?.id ?? null,
        error: sent ? null : (ticket?.message ?? 'Retry failed'),
        sent_at: sent ? new Date().toISOString() : null,
      })
      .eq('campaign_id', campaignId)
      .eq('push_token', token);
  }
  return { retried: tokens.length, sent: result.tickets.filter((t: any) => t?.status === 'ok').length };
}

export async function pauseCampaign(campaignId: string) {
  await supabaseAdmin.from('notification_campaigns').update({ paused: true, status: 'scheduled' }).eq('id', campaignId);
}

export async function resumeCampaign(campaignId: string) {
  await supabaseAdmin.from('notification_campaigns').update({ paused: false }).eq('id', campaignId);
}

// Recurring campaign handling: process-due should reschedule recurrence
export async function rescheduleRecurring(campaignId: string) {
  const { data: campaign } = await supabaseAdmin.from('notification_campaigns').select('recurrence,scheduled_at').eq('id', campaignId).single();
  if (!campaign?.recurrence) return;
  const base = campaign.scheduled_at ? new Date(campaign.scheduled_at) : new Date();
  const next = new Date(base);
  if (campaign.recurrence === 'daily') next.setDate(next.getDate() + 1);
  else if (campaign.recurrence === 'weekly') next.setDate(next.getDate() + 7);
  await supabaseAdmin.from('notification_campaigns').update({ scheduled_at: next.toISOString(), status: 'scheduled', paused: false }).eq('id', campaignId);
}