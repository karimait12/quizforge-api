import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession } from '@/lib/admin-auth';

export async function writeAuditLog(action: string, targetType: string, targetId?: string, metadata: Record<string, unknown> = {}) {
  const session = await getAdminSession();
  await supabaseAdmin.from('admin_audit_logs').insert({
    admin_user_id: session?.sub ?? null,
    action,
    target_type: targetType,
    target_id: targetId ?? null,
    metadata,
    created_at: new Date().toISOString(),
  });
}