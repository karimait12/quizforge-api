'use server';

import { revalidatePath } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { writeAuditLog } from '@/lib/audit';

async function requirePermission(permission: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, permission)) throw new Error('Forbidden');
}

export async function saveGamificationConfig(formData: FormData) {
  await requirePermission('gamification:write');
  const session = await getAdminSession();
  const xpRules = JSON.parse(String(formData.get('xpRules') ?? '{}'));
  const levels = JSON.parse(String(formData.get('levels') ?? '[]'));
  const achievements = JSON.parse(String(formData.get('achievements') ?? '[]'));

  const { data: existing } = await supabaseAdmin.from('gamification_config').select('id').limit(1).maybeSingle();
  if (existing?.id) {
    await supabaseAdmin.from('gamification_config').update({
      xp_rules: xpRules,
      levels,
      achievements,
      updated_by: session?.sub ?? null,
      updated_at: new Date().toISOString(),
    }).eq('id', existing.id);
  } else {
    await supabaseAdmin.from('gamification_config').insert({
      xp_rules: xpRules,
      levels,
      achievements,
      updated_by: session?.sub ?? null,
    });
  }
  await writeAuditLog('gamification.config.update', 'gamification_config', existing?.id ?? 'new', {});
  revalidatePath('/admin/gamification');
}