// Shared authorization for the maintenance guard and the admin toggle route.
// Edge-safe: no Node-only APIs are used here.

import { supabaseForUser } from '@/lib/supabase-admin';
import { constantTimeEqual } from '@/lib/timing';

type HeaderCarrier = { headers: Headers };

/** `x-maintenance-bypass` must equal MAINTENANCE_BYPASS_SECRET (constant time). */
export async function hasBypassHeader(req: HeaderCarrier): Promise<boolean> {
  const header = req.headers.get('x-maintenance-bypass');
  const secret = process.env.MAINTENANCE_BYPASS_SECRET;
  if (!header || !secret) return false;
  return constantTimeEqual(header, secret);
}

/**
 * True when the request carries a valid Supabase access token whose user id is
 * listed in ADMIN_USER_IDS. The token is verified by Supabase Auth, so a
 * forged JWT `sub` cannot grant the bypass.
 */
export async function isAllowedAdminUser(req: HeaderCarrier): Promise<boolean> {
  const allowedIds = (process.env.ADMIN_USER_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (allowedIds.length === 0) return false;

  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;

  try {
    const client = supabaseForUser(token);
    const { data } = await client.auth.getUser(token);
    return Boolean(data.user && allowedIds.includes(data.user.id));
  } catch {
    return false;
  }
}

export async function hasMaintenanceBypass(req: HeaderCarrier): Promise<boolean> {
  if (await hasBypassHeader(req)) return true;
  return isAllowedAdminUser(req);
}
