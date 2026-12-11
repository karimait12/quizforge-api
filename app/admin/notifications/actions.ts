'use server';

import { revalidatePath } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { writeAuditLog } from '@/lib/audit';
import { resolveAudience, type AudienceFilter } from '@/lib/notifications';
import { sendCampaign as sendCampaignById } from '@/lib/notification-campaigns';

async function requirePermission(permission: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, permission)) throw new Error('Forbidden');
  return session;
}

function audienceFromForm(formData: FormData): AudienceFilter {
  const type = String(formData.get('audienceType') ?? 'all') as AudienceFilter['type'];
  const userIds = String(formData.get('userIds') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return {
    type,
    userIds,
    minLevel: Number(formData.get('minLevel') || 0) || undefined,
    maxLevel: Number(formData.get('maxLevel') || 0) || undefined,
    plan: String(formData.get('plan') || 'free'),
    inactiveDays: Number(formData.get('inactiveDays') || 14) || undefined,
    language: String(formData.get('language') || '') || undefined,
  };
}

export async function createCampaign(formData: FormData) {
  await requirePermission('notifications:write');
  const session = await getAdminSession();
  const title = String(formData.get('title') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  if (!title || !body) throw new Error('Title and body are required');

  const scheduledAt = String(formData.get('scheduledAt') ?? '').trim();
  const status = scheduledAt ? 'scheduled' : 'draft';

  const priority = String(formData.get('priority') ?? 'normal');
  const language = String(formData.get('language') ?? 'en');
  const imageUrl = String(formData.get('imageUrl') ?? '').trim() || null;
  const expiresAt = String(formData.get('expiresAt') ?? '').trim();
  const category = String(formData.get('category') ?? 'general');
  const actionButtonsRaw = String(formData.get('actionButtons') ?? '').trim();
  let actionButtons: any[] = [];
  try { if (actionButtonsRaw) actionButtons = JSON.parse(actionButtonsRaw); } catch {}
  const idempotencyKey = String(formData.get('idempotencyKey') ?? '').trim() || null;

  const { data, error } = await supabaseAdmin
    .from('notification_campaigns')
    .insert({
      title,
      body,
      notification_type: String(formData.get('notificationType') ?? 'push'),
      icon_url: String(formData.get('iconUrl') ?? '').trim() || null,
      image_url: imageUrl,
      deep_link: String(formData.get('deepLink') ?? '').trim() || null,
      audience: audienceFromForm(formData),
      scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
      recurrence: String(formData.get('recurrence') ?? '').trim() || null,
      status,
      priority,
      language,
      expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
      category,
      action_buttons: actionButtons,
      idempotency_key: idempotencyKey,
      created_by: session?.sub ?? null,
      stats: { recipients: 0, sent: 0, failed: 0, opened: 0, clicked: 0 },
    })
    .select('id')
    .single();

  if (error || !data) throw new Error(error?.message ?? 'Could not create campaign');
  await writeAuditLog('notification.create', 'notification_campaign', data.id, { title, status });
  revalidatePath('/admin/notifications');
  return data.id;
}

export async function sendCampaign(campaignId: string) {
  await requirePermission('notifications:write');
  await sendCampaignById(campaignId);
  revalidatePath('/admin/notifications');
}

export async function cancelCampaign(campaignId: string) {
  await requirePermission('notifications:write');
  await supabaseAdmin.from('notification_campaigns').update({ status: 'cancelled' }).eq('id', campaignId).in('status', ['draft', 'scheduled']);
  await writeAuditLog('notification.cancel', 'notification_campaign', campaignId, {});
  revalidatePath('/admin/notifications');
}

export async function duplicateCampaign(campaignId: string) {
  await requirePermission('notifications:write');
  const { data: campaign } = await supabaseAdmin.from('notification_campaigns').select('*').eq('id', campaignId).single();
  if (!campaign) throw new Error('Campaign not found');
  const session = await getAdminSession();
  const { data } = await supabaseAdmin
    .from('notification_campaigns')
    .insert({
      title: `${campaign.title} (copy)`,
      body: campaign.body,
      notification_type: campaign.notification_type,
      icon_url: campaign.icon_url,
      deep_link: campaign.deep_link,
      audience: campaign.audience,
      scheduled_at: null,
      recurrence: campaign.recurrence,
      status: 'draft',
      created_by: session?.sub ?? null,
      stats: { recipients: 0, sent: 0, failed: 0, opened: 0, clicked: 0 },
    })
    .select('id')
    .single();
  await writeAuditLog('notification.duplicate', 'notification_campaign', campaignId, { newCampaignId: data?.id });
  revalidatePath('/admin/notifications');
}

export async function createAndSendCampaign(formData: FormData): Promise<void> {
  const id = await createCampaign(formData);
  await sendCampaignById(id);
  revalidatePath('/admin/notifications');
  revalidatePath('/admin/notifications/campaigns');
}

export async function deleteCampaign(campaignId: string) {
  await requirePermission('notifications:write');
  await supabaseAdmin.from('notification_campaigns').delete().eq('id', campaignId);
  await writeAuditLog('notification.delete', 'notification_campaign', campaignId, {});
  revalidatePath('/admin/notifications');
}

export async function processDueCampaigns(): Promise<void> {
  await requirePermission('notifications:write');
  const { supabaseAdmin } = await import('@/lib/supabase-admin');
  const { sendCampaign, rescheduleRecurring } = await import('@/lib/notification-campaigns');
  const now = new Date().toISOString();
  const { data: campaigns } = await supabaseAdmin
    .from('notification_campaigns')
    .select('id, recurrence')
    .eq('status', 'scheduled')
    .eq('paused', false)
    .lte('scheduled_at', now);
  for (const c of campaigns ?? []) {
    try {
      await sendCampaign(c.id);
      if (c.recurrence) await rescheduleRecurring(c.id);
    } catch {
      // ignore
    }
  }
  revalidatePath('/admin/notifications');
}

export async function retryFailed(campaignId: string) {
  await requirePermission('notifications:write');
  const { retryFailedDeliveries } = await import('@/lib/notification-campaigns');
  await retryFailedDeliveries(campaignId);
  revalidatePath('/admin/notifications');
}

export async function pauseCampaignAction(campaignId: string) {
  await requirePermission('notifications:write');
  const { pauseCampaign } = await import('@/lib/notification-campaigns');
  await pauseCampaign(campaignId);
  await writeAuditLog('notification.pause', 'notification_campaign', campaignId, {});
  revalidatePath('/admin/notifications');
}

export async function resumeCampaignAction(campaignId: string) {
  await requirePermission('notifications:write');
  const { resumeCampaign } = await import('@/lib/notification-campaigns');
  await resumeCampaign(campaignId);
  await writeAuditLog('notification.resume', 'notification_campaign', campaignId, {});
  revalidatePath('/admin/notifications');
}

export async function sendTestNotification(formData: FormData): Promise<void> {
  await requirePermission('notifications:write');
  const { supabaseAdmin } = await import('@/lib/supabase-admin');
  const { isExpoPushToken, sendExpoPush } = await import('@/lib/notifications');
  const title = String(formData.get('title') ?? 'Test').trim();
  const body = String(formData.get('body') ?? 'Test notification').trim();
  const userId = String(formData.get('userId') ?? '').trim();
  const token = String(formData.get('token') ?? '').trim();

  let tokens: string[] = [];
  if (token) tokens = [token];
  else if (userId) {
    const { data } = await supabaseAdmin.from('push_tokens').select('token').eq('user_id', userId);
    tokens = (data ?? []).map((i: any) => i.token);
  }
  const valid = tokens.filter(isExpoPushToken);
  if (!valid.length) throw new Error('No valid Expo push token found');
  const result = await sendExpoPush(valid, title, body, { url: '/(tabs)/home' });
  await writeAuditLog('notification.test', 'notification_campaign', 'test', { requested: valid.length, ok: result.ok });
  // result ignored by form action; logged above
}