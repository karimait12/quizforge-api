import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase-admin';
import {
  createSessionToken,
  hashPassword,
  rolePermissions,
  verifyPassword,
  type AdminRole,
} from '@/lib/admin-auth';

export async function POST(req: NextRequest) {
  let body: any = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const password = String(body?.password ?? '');
  const email = String(body?.email ?? process.env.ADMIN_EMAIL ?? 'admin@quizforge.local').trim().toLowerCase();

  if (!password) {
    return NextResponse.json({ error: 'Password is required' }, { status: 400 });
  }

  const { data: existing, error: lookupError } = await supabaseAdmin
    .from('admin_users')
    .select('id, email, password_hash, role, permissions, status')
    .eq('email', email)
    .maybeSingle();

  if (lookupError) {
    return NextResponse.json({ error: lookupError.message }, { status: 500 });
  }

  let admin = existing;

  if (!admin) {
    const { count, error: countError } = await supabaseAdmin
      .from('admin_users')
      .select('id', { count: 'exact', head: true });

    if (countError) {
      return NextResponse.json({ error: countError.message }, { status: 500 });
    }

    const bootstrapPassword = process.env.ADMIN_PASSWORD ?? '';
    if ((count ?? 0) === 0 && bootstrapPassword && password === bootstrapPassword) {
      const { data: created, error: createError } = await supabaseAdmin
        .from('admin_users')
        .insert({
          email,
          password_hash: hashPassword(password),
          full_name: 'Super Admin',
          role: 'super_admin',
          permissions: [],
          status: 'active',
        })
        .select('id, email, password_hash, role, permissions, status')
        .single();

      if (createError || !created) {
        return NextResponse.json({ error: createError?.message ?? 'Could not create admin' }, { status: 500 });
      }
      admin = created;
    } else {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
  }

  if (!admin || admin.status !== 'active' || !verifyPassword(password, admin.password_hash)) {
    return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
  }

  await supabaseAdmin
    .from('admin_users')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', admin.id);

  const token = await createSessionToken({
    sub: admin.id,
    email: admin.email,
    role: admin.role as AdminRole,
    permissions: rolePermissions(admin.role as AdminRole, Array.isArray(admin.permissions) ? admin.permissions : []),
  });

  const store = await cookies();
  store.set('quizforge_admin_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 8,
  });

  await supabaseAdmin.from('admin_audit_logs').insert({
    admin_user_id: admin.id,
    action: 'admin.login',
    target_type: 'admin_user',
    target_id: admin.id,
    metadata: { email: admin.email, role: admin.role },
    ip_address: req.headers.get('x-forwarded-for') ?? req.headers.get('x-real-ip'),
    user_agent: req.headers.get('user-agent'),
  });

  return NextResponse.json({ ok: true });
}