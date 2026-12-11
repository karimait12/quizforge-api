'use server';

import { revalidatePath } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { writeAuditLog } from '@/lib/audit';

async function requirePermission(permission: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, permission)) throw new Error('Forbidden');
}

export async function updateSetting(key: string, formData: FormData) {
  await requirePermission('settings:write');
  const raw = String(formData.get('value') ?? '{}');
  let value: unknown = {};
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Value must be valid JSON');
  }
  await supabaseAdmin
    .from('platform_settings')
    .upsert({ key, value, updated_by: (await getAdminSession())?.sub ?? null, updated_at: new Date().toISOString() });
  await writeAuditLog('settings.update', 'platform_setting', key, { value });
  revalidatePath('/admin/settings');
}