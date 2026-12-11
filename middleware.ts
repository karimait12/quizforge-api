import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import {
  buildMaintenanceError,
  getCachedAppConfig,
  localeFromRequest,
  retryAfterSeconds,
  type AppConfigRow,
} from '@/lib/app-status';
import { hasBypassHeader, hasMaintenanceBypass } from '@/lib/maintenance-auth';
import { apiCorsHeaders, isApiPreflight, withApiCors } from '@/lib/api-cors';

const COOKIE_NAME = 'quizforge_admin_session';
const PUBLIC_ADMIN_PATHS = new Set(['/admin/login', '/api/admin/login']);
const CRON_SECRET_API_PATHS = new Set([
  '/api/admin/notifications/process-due',
  '/api/admin/notifications/check-receipts',
]);
// Reachable with either the admin cookie or x-maintenance-bypass, so an admin
// can turn maintenance off even while the guard is active.
const SECRET_ADMIN_API_PATHS = new Set(['/api/admin/maintenance']);
// These two must stay reachable while maintenance is on (the app uses
// app-status to discover that maintenance has ended).
const MAINTENANCE_EXEMPT_PATHS = new Set(['/api/app-status', '/api/health']);
function secret() {
  const value = process.env.ADMIN_SESSION_SECRET;
  if (!value || value.length < 32) {
    throw new Error('ADMIN_SESSION_SECRET must be configured (at least 32 characters) in all environments.');
  }
  return new TextEncoder().encode(value);
}

async function hasValidSession(req: NextRequest) {
  const token = req.cookies.get(COOKIE_NAME)?.value;
  if (!token) return false;
  try {
    await jwtVerify(token, secret());
    return true;
  } catch {
    return false;
  }
}

/** 503 for every API route while maintenance is on, unless the caller bypasses. */
async function maintenanceGuard(req: NextRequest): Promise<NextResponse | null> {
  let config: AppConfigRow | null = null;
  try {
    config = await getCachedAppConfig();
  } catch (error) {
    // Defensive: the loader already fails open and logs. Never block on error.
    console.error('[maintenance] config read failed (failing open)', error);
    config = null;
  }
  if (!config?.maintenance_enabled) return null;
  if (await hasMaintenanceBypass(req)) return null;
  // An authenticated admin-panel session is also an admin: let it reach the
  // toggle API so maintenance can be turned off from the dashboard.
  if (req.cookies.get(COOKIE_NAME)?.value && (await hasValidSession(req))) return null;

  return NextResponse.json(buildMaintenanceError(config, localeFromRequest(req)), {
    status: 503,
    headers: {
      'Retry-After': String(retryAfterSeconds(config.maintenance_eta)),
      'Cache-Control': 'no-store',
    },
  });
}

export async function middleware(req: NextRequest) {
  const startedAt = Date.now();

  // Absolute guarantee: an API preflight is never redirected or challenged.
  // Keep this ahead of all other logic, including admin login redirects.
  if (isApiPreflight(req)) {
    return new NextResponse(null, { status: 204, headers: apiCorsHeaders(req) });
  }

  const response = await handleRequest(req);
  if (req.nextUrl.pathname.startsWith('/api/')) {
    response.headers.set('X-Response-Ms', String(Date.now() - startedAt));
  }
  return response;
}

async function handleRequest(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApiPath = pathname.startsWith('/api/');

  // Defense in depth: preflight is normally short-circuited in middleware().
  if (isApiPath && req.method === 'OPTIONS') {
    return new NextResponse(null, { status: 204, headers: apiCorsHeaders(req) });
  }

  if (pathname === '/admin/login') {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  if (isApiPath && !MAINTENANCE_EXEMPT_PATHS.has(pathname)) {
    const blocked = await maintenanceGuard(req);
    if (blocked) return withApiCors(req, blocked);
  }

  const isAdminArea = pathname.startsWith('/admin') || pathname.startsWith('/api/admin');
  const secretAdminAccess =
    SECRET_ADMIN_API_PATHS.has(pathname) && (await hasBypassHeader(req));
  if (
    !isAdminArea ||
    PUBLIC_ADMIN_PATHS.has(pathname) ||
    CRON_SECRET_API_PATHS.has(pathname) ||
    secretAdminAccess
  ) {
    const response = NextResponse.next();
    return isApiPath ? withApiCors(req, response) : response;
  }

  if (await hasValidSession(req)) {
    const response = NextResponse.next();
    return isApiPath ? withApiCors(req, response) : response;
  }

  if (isApiPath) {
    return withApiCors(
      req,
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    );
  }

  const url = req.nextUrl.clone();
  url.pathname = '/admin/login';
  url.searchParams.set('next', pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/admin/:path*', '/api/:path*'],
};
