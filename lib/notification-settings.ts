import { supabaseAdmin } from '@/lib/supabase-admin';

export type NotificationControls = {
  globalEnabled: boolean;
  emergencyMode: { enabled: boolean; title: string; body: string };
  maintenanceMode: { enabled: boolean; title: string; body: string };
  pauseScheduled: boolean;
  rateLimitPerMinute: number;
  retryPolicy: { maxAttempts: number; baseDelaySeconds: number };
  defaults: { language: string; priority: string; reminderHour: number; reminderMinute: number };
};

async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const { data } = await supabaseAdmin.from('platform_settings').select('value').eq('key', key).maybeSingle();
  if (!data?.value) return fallback;
  return { ...fallback, ...(data.value as any) };
}

export async function getNotificationControls(): Promise<NotificationControls> {
  const [global, emergency, maintenance, pause, rate, retry, defaults] = await Promise.all([
    getSetting('notifications_global_enabled', { enabled: true }),
    getSetting('notifications_emergency_mode', { enabled: false, title: '', body: '' }),
    getSetting('notifications_maintenance_mode', { enabled: false, title: '', body: '' }),
    getSetting('notifications_pause_scheduled', { paused: false }),
    getSetting('notifications_rate_limit', { perMinute: 60 }),
    getSetting('notifications_retry_policy', { maxAttempts: 3, baseDelaySeconds: 30 }),
    getSetting('notifications_defaults', { language: 'en', priority: 'normal', reminderHour: 19, reminderMinute: 0 }),
  ]);
  return {
    globalEnabled: global.enabled ?? true,
    emergencyMode: emergency,
    maintenanceMode: maintenance,
    pauseScheduled: pause.paused ?? false,
    rateLimitPerMinute: rate.perMinute ?? 60,
    retryPolicy: retry,
    defaults: defaults,
  };
}

export async function setNotificationControl(key: string, value: any) {
  const { error } = await supabaseAdmin
    .from('platform_settings')
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw new Error(error.message);
}