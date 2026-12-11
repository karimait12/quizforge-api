import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { hasBypassHeader } from '@/lib/maintenance-auth';

export const dynamic = 'force-dynamic';

function pick(body: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in body) return body[key];
  }
  return undefined;
}

function optionalString(
  value: unknown,
  field: string
): string | null | undefined | { error: string } {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return { error: `${field} must be a string or null` };
  return value;
}

/**
 * Secret-protected (or admin-cookie protected) toggle for maintenance mode.
 * Header form:  x-maintenance-bypass: <MAINTENANCE_BYPASS_SECRET>
 * Body accepts camelCase or snake_case keys; omitted fields are untouched.
 */
export async function POST(req: NextRequest) {
  let authorized = await hasBypassHeader(req);
  if (!authorized) {
    const session = await getAdminSession();
    authorized = hasPermission(session, 'settings:write');
  }
  if (!authorized) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Not authorized to change app status.' } },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return NextResponse.json(
      { error: { code: 'INVALID_BODY', message: 'Expected a JSON object.' } },
      { status: 400 }
    );
  }
  const body = raw as Record<string, unknown>;

  const patch: Record<string, unknown> = { id: 1, updated_at: new Date().toISOString() };

  const enabled = pick(body, 'maintenanceEnabled', 'maintenance_enabled');
  if (enabled !== undefined) {
    if (typeof enabled !== 'boolean') {
      return NextResponse.json(
        { error: { code: 'INVALID_BODY', message: 'maintenanceEnabled must be a boolean.' } },
        { status: 400 }
      );
    }
    patch.maintenance_enabled = enabled;
  }

  const stringFields: [string, string[]][] = [
    ['maintenance_title_ar', ['titleAr', 'maintenance_title_ar']],
    ['maintenance_title_en', ['titleEn', 'maintenance_title_en']],
    ['maintenance_title_fr', ['titleFr', 'maintenance_title_fr']],
    ['maintenance_message_ar', ['messageAr', 'maintenance_message_ar']],
    ['maintenance_message_en', ['messageEn', 'maintenance_message_en']],
    ['maintenance_message_fr', ['messageFr', 'maintenance_message_fr']],
    ['min_app_version', ['minAppVersion', 'min_app_version']],
    ['update_url_ios', ['updateUrlIos', 'update_url_ios']],
    ['update_url_android', ['updateUrlAndroid', 'update_url_android']],
  ];

  for (const [column, keys] of stringFields) {
    const value = optionalString(pick(body, ...keys), column);
    if (value && typeof value === 'object' && 'error' in value) {
      return NextResponse.json(
        { error: { code: 'INVALID_BODY', message: value.error } },
        { status: 400 }
      );
    }
    if (value !== undefined) patch[column] = value;
  }

  const etaValue = pick(body, 'eta', 'maintenanceEta', 'maintenance_eta');
  if (etaValue !== undefined) {
    if (etaValue === null || etaValue === '') {
      patch.maintenance_eta = null;
    } else if (typeof etaValue === 'string' && !Number.isNaN(new Date(etaValue).getTime())) {
      patch.maintenance_eta = new Date(etaValue).toISOString();
    } else {
      return NextResponse.json(
        { error: { code: 'INVALID_BODY', message: 'eta must be an ISO date or null.' } },
        { status: 400 }
      );
    }
  }

  const { error } = await supabaseAdmin
    .from('app_config')
    .upsert(patch, { onConflict: 'id' });

  if (error) {
    console.error('[admin/maintenance] failed to update app_config', error);
    return NextResponse.json(
      { error: { code: 'DB_ERROR', message: 'Could not save app status.' } },
      { status: 500 }
    );
  }

  return NextResponse.json(
    { ok: true, maintenance: patch.maintenance_enabled ?? null },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
