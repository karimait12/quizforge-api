'use server';

import { revalidatePath } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { writeAuditLog } from '@/lib/audit';

async function requirePermission(permission: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, permission)) throw new Error('Forbidden');
}

export async function updateFeatureFlag(key: string, formData: FormData) {
  await requirePermission('feature_flags:write');
  const enabled = formData.get('enabled') === 'on';
  const rollout = Math.max(0, Math.min(100, Number(formData.get('rollout') || 100)));
  await supabaseAdmin
    .from('feature_flags')
    .update({ enabled, rollout_percentage: rollout, updated_at: new Date().toISOString(), updated_by: (await getAdminSession())?.sub ?? null })
    .eq('key', key);
  await writeAuditLog('feature_flag.update', 'feature_flag', key, { enabled, rollout });
  revalidatePath('/admin/feature-flags');
}