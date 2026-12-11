'use server';

import { revalidatePath } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase-admin';
import {
  getAdminSession,
  hasPermission,
  hashPassword,
  rolePermissions,
  type AdminRole,
} from '@/lib/admin-auth';
import { writeAuditLog } from '@/lib/audit';

const ADMIN_ROLES: AdminRole[] = ['super_admin', 'admin', 'support', 'content_manager', 'analyst'];

function parseRole(value: FormDataEntryValue | null): AdminRole {
  const role = String(value ?? 'admin') as AdminRole;
  if (!ADMIN_ROLES.includes(role)) {
    throw new Error(`Invalid role: ${role}`);
  }
  return role;
}

async function requirePermission(permission: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, permission)) {
    throw new Error('Forbidden');
  }
  return session;
}

export async function updateAdminRole(adminId: string, formData: FormData) {
  const session = await requirePermission('settings:write');
  const role = parseRole(formData.get('role'));
  const permissions = rolePermissions(role);
  await supabaseAdmin
    .from('admin_users')
    .update({ role, permissions })
    .eq('id', adminId);
  await writeAuditLog('admin.role.update', 'admin_user', adminId, { role, by: session.sub });
  revalidatePath('/admin/roles');
}

export async function createAdmin(formData: FormData) {
  const session = await requirePermission('settings:write');
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const fullName = String(formData.get('full_name') ?? '').trim() || null;
  const password = String(formData.get('password') ?? '');
  const role = parseRole(formData.get('role'));

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  if (password.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }

  const { data: existing } = await supabaseAdmin
    .from('admin_users')
    .select('id')
    .eq('email', email)
    .maybeSingle();
  if (existing) {
    throw new Error('An administrator with this email already exists.');
  }

  const { data, error } = await supabaseAdmin
    .from('admin_users')
    .insert({
      email,
      password_hash: hashPassword(password),
      full_name: fullName,
      role,
      permissions: rolePermissions(role),
      status: 'active',
    })
    .select('id')
    .single();
  if (error) {
    throw new Error(error.message);
  }

  await writeAuditLog('admin.create', 'admin_user', data.id, { role, email, by: session.sub });
  revalidatePath('/admin/roles');
}
