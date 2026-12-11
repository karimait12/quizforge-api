'use server';

import { revalidatePath } from 'next/cache';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { writeAuditLog } from '@/lib/audit';
import { setNotificationControl } from '@/lib/notification-settings';

async function requirePermission(permission: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, permission)) throw new Error('Forbidden');
  return session;
}

export async function updateControl(formData: FormData) {
  await requirePermission('settings:write');
  const key = String(formData.get('key') ?? '').trim();
  const valueRaw = String(formData.get('value') ?? '').trim();
  let value: any = valueRaw;
  try { value = JSON.parse(valueRaw); } catch {}
  if (!key) throw new Error('key required');
  const map: Record<string, string> = {
    globalEnabled: 'notifications_global_enabled',
    emergencyMode: 'notifications_emergency_mode',
    maintenanceMode: 'notifications_maintenance_mode',
    pauseScheduled: 'notifications_pause_scheduled',
    rateLimit: 'notifications_rate_limit',
    retryPolicy: 'notifications_retry_policy',
    defaults: 'notifications_defaults',
  };
  const settingKey = map[key] ?? key;
  // normalize simple toggles
  if (key === 'globalEnabled') value = { enabled: value === true || value === 'true' };
  if (key === 'pauseScheduled') value = { paused: value === true || value === 'true' };
  await setNotificationControl(settingKey, value);
  await writeAuditLog('notification.settings.update', 'platform_setting', settingKey, { value });
  revalidatePath('/admin/notifications/settings');
}

export async function toggleAutomation(formData: FormData) {
  await requirePermission('notifications:write');
  const { supabaseAdmin } = await import('@/lib/supabase-admin');
  const id = String(formData.get('id') ?? '').trim();
  const enabled = String(formData.get('enabled') ?? '') === 'true';
  await supabaseAdmin.from('notification_automations').update({ enabled, updated_at: new Date().toISOString() }).eq('id', id);
  await writeAuditLog('notification.automation.toggle', 'notification_automation', id, { enabled });
  revalidatePath('/admin/notifications/automations');
}