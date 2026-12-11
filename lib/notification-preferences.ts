import { supabaseAdmin } from '@/lib/supabase-admin';

export type NotificationPreferences = {
  user_id: string;
  push_enabled: boolean;
  in_app_enabled: boolean;
  email_enabled: boolean;
  sms_enabled: boolean;
  categories: Record<string, boolean>;
  promotional_enabled: boolean;
  learning_reminders: boolean;
  reminder_frequency: 'off' | 'daily' | 'weekly';
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  language: 'ar' | 'fr' | 'en';
  updated_at: string;
};

const DEFAULTS: Omit<NotificationPreferences, 'user_id' | 'updated_at'> = {
  push_enabled: true,
  in_app_enabled: true,
  email_enabled: true,
  sms_enabled: false,
  categories: { learning: true, promotions: true, achievements: true, security: true, system: true },
  promotional_enabled: true,
  learning_reminders: true,
  reminder_frequency: 'daily',
  quiet_hours_start: null,
  quiet_hours_end: null,
  language: 'en',
};

type PreferencesClient = { from: (table: string) => any };

export async function getPreferences(
  userId: string,
  client: PreferencesClient = supabaseAdmin as any,
): Promise<NotificationPreferences> {
  const { data } = await client
    .from('notification_preferences')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (data) return data as NotificationPreferences;
  // Auto-create
  const { data: created } = await client
    .from('notification_preferences')
    .insert({ user_id: userId, ...DEFAULTS })
    .select('*')
    .single();
  return (created ?? { user_id: userId, ...DEFAULTS, updated_at: new Date().toISOString() }) as NotificationPreferences;
}

export async function upsertPreferences(userId: string, patch: Partial<NotificationPreferences>) {
  const current = await getPreferences(userId);
  const next = { ...current, ...patch, user_id: userId, updated_at: new Date().toISOString() };
  const { data, error } = await supabaseAdmin
    .from('notification_preferences')
    .upsert(next, { onConflict: 'user_id' })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as NotificationPreferences;
}

export function isCategoryAllowed(prefs: NotificationPreferences, category: string, promotional: boolean) {
  if (!prefs.in_app_enabled && !prefs.push_enabled && !prefs.email_enabled) return false;
  if (promotional && !prefs.promotional_enabled) return false;
  const cat = prefs.categories?.[category];
  if (cat === false) return false;
  return true;
}

export function inQuietHours(prefs: NotificationPreferences) {
  if (!prefs.quiet_hours_start || !prefs.quiet_hours_end) return false;
  const now = new Date();
  const [sh, sm] = prefs.quiet_hours_start.split(':').map(Number);
  const [eh, em] = prefs.quiet_hours_end.split(':').map(Number);
  const minutes = now.getHours() * 60 + now.getMinutes();
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  if (start <= end) return minutes >= start && minutes <= end;
  return minutes >= start || minutes <= end;
}