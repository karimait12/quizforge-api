'use server';

import { revalidatePath } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { writeAuditLog } from '@/lib/audit';

async function requirePermission(permission: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, permission)) {
    throw new Error('Forbidden');
  }
  return session;
}

export async function suspendUser(userId: string, reason: string) {
  await requirePermission('users:write');
  await supabaseAdmin
    .from('profiles')
    .update({ status: 'suspended', suspended_at: new Date().toISOString(), suspension_reason: reason || null })
    .eq('id', userId);
  await supabaseAdmin.auth.admin.updateUserById(userId, { ban_duration: '876000h' }).catch(() => null);
  await writeAuditLog('user.suspend', 'user', userId, { reason });
  revalidatePath(`/admin/users/${userId}`);
  revalidatePath('/admin/users');
}

export async function reactivateUser(userId: string) {
  await requirePermission('users:write');
  await supabaseAdmin
    .from('profiles')
    .update({ status: 'active', suspended_at: null, suspension_reason: null })
    .eq('id', userId);
  await supabaseAdmin.auth.admin.updateUserById(userId, { ban_duration: 'none' }).catch(() => null);
  await writeAuditLog('user.reactivate', 'user', userId, {});
  revalidatePath(`/admin/users/${userId}`);
  revalidatePath('/admin/users');
}

export async function deleteUser(userId: string) {
  await requirePermission('users:write');
  await supabaseAdmin.from('profiles').update({ status: 'deleted' }).eq('id', userId);
  await supabaseAdmin.auth.admin.deleteUser(userId).catch(() => null);
  await writeAuditLog('user.delete', 'user', userId, {});
  revalidatePath('/admin/users');
}

export async function addAdminNote(userId: string, note: string) {
  await requirePermission('users:write');
  const session = await getAdminSession();
  if (!note.trim()) return;
  await supabaseAdmin.from('admin_notes').insert({
    user_id: userId,
    admin_user_id: session?.sub ?? null,
    note: note.trim(),
  });
  await writeAuditLog('user.note', 'user', userId, { note: note.trim() });
  revalidatePath(`/admin/users/${userId}`);
}