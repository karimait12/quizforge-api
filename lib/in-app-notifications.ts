import { supabaseAdmin } from '@/lib/supabase-admin';

export async function createInAppNotifications(params: {
  userIds: string[];
  campaignId?: string | null;
  title: string;
  body: string;
  imageUrl?: string | null;
  deepLink?: string | null;
  actionButtons?: any[];
  category?: string;
  priority?: string;
  language?: string;
  expiresAt?: string | null;
}) {
  if (!params.userIds.length) return { inserted: 0 };
  const rows = params.userIds.map((uid) => ({
    user_id: uid,
    campaign_id: params.campaignId ?? null,
    title: params.title,
    body: params.body,
    image_url: params.imageUrl ?? null,
    deep_link: params.deepLink ?? null,
    action_buttons: params.actionButtons ?? [],
    category: params.category ?? 'general',
    priority: params.priority ?? 'normal',
    language: params.language ?? 'en',
    expires_at: params.expiresAt ?? null,
  }));
  const { error } = await supabaseAdmin.from('in_app_notifications').insert(rows);
  if (error) throw new Error(error.message);
  return { inserted: rows.length };
}