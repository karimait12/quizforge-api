import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';

export type AdminRole = 'super_admin' | 'admin' | 'support' | 'content_manager' | 'analyst';

export type AdminSession = {
  sub: string;
  email: string;
  role: AdminRole;
  permissions: string[];
  exp: number;
};

const SESSION_COOKIE = 'quizforge_admin_session';
const SESSION_TTL_SECONDS = 60 * 60 * 8;

const ROLE_PERMISSIONS: Record<AdminRole, string[]> = {
  super_admin: ['*'],
  admin: [
    'dashboard:read',
    'users:read',
    'users:write',
    'quizzes:read',
    'quizzes:write',
    'notifications:*',
    'analytics:read',
    'gamification:*',
    'ai:read',
    'ai:write',
    'feature_flags:*',
    'support:*',
    'audit:read',
    'settings:read',
    'settings:write',
    'subscriptions:read',
  ],
  support: ['dashboard:read', 'users:read', 'support:*', 'notifications:read'],
  content_manager: ['dashboard:read', 'quizzes:*', 'content:*', 'analytics:read'],
  analyst: ['dashboard:read', 'analytics:read', 'audit:read', 'users:read'],
};

function sessionSecret() {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('ADMIN_SESSION_SECRET must be configured (at least 32 characters) in all environments.');
  }
  return new TextEncoder().encode(secret);
}

export function hasPermission(session: AdminSession | null, permission: string) {
  if (!session) return false;
  if (session.permissions.includes('*') || session.role === 'super_admin') return true;
  return session.permissions.some((item) => {
    if (item === permission) return true;
    if (item.endsWith(':*')) return permission.startsWith(item.slice(0, -1));
    if (item.endsWith('*')) return permission.startsWith(item.slice(0, -1));
    return false;
  });
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, storedHash: string) {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hash] = parts;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

export async function createSessionToken(session: Omit<AdminSession, 'exp'>) {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 8;
  return new SignJWT({ ...session, exp })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(sessionSecret());
}

export async function verifySessionToken(token: string): Promise<AdminSession | null> {
  try {
    const { payload } = await jwtVerify(token, sessionSecret());
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string' || typeof payload.role !== 'string') {
      return null;
    }
    const role = payload.role as AdminRole;
    return {
      sub: payload.sub,
      email: payload.email,
      role,
      permissions: Array.isArray(payload.permissions) ? payload.permissions.map(String) : ROLE_PERMISSIONS[role] ?? [],
      exp: Number(payload.exp ?? 0),
    };
  } catch {
    return null;
  }
}

export async function getAdminSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

export function sessionCookieName() {
  return SESSION_COOKIE;
}

export function rolePermissions(role: AdminRole, permissions: string[] = []) {
  if (permissions.length > 0) return permissions;
  return ROLE_PERMISSIONS[role];
}

export async function requireAdmin(permission?: string) {
  const session = await getAdminSession();
  if (!session) return null;
  if (permission && !hasPermission(session, permission)) return null;
  return session;
}