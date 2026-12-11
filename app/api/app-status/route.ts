import { NextRequest, NextResponse } from 'next/server';
import { buildAppStatus, getCachedAppConfig } from '@/lib/app-status';

export const dynamic = 'force-dynamic';

/**
 * Public, unauthenticated and cheap: one cached service-role read (15s) and no
 * AI/storage/analytics work. The app calls this on launch, on foreground and
 * every 30s while maintenance is active. Any failure fails open.
 */
export async function GET(req: NextRequest) {
  let row = null;
  try {
    row = await getCachedAppConfig();
  } catch (error) {
    // getCachedAppConfig already logs and fails open; keep this defensive.
    console.error('[app-status] unexpected error (failing open)', error);
  }

  return NextResponse.json(buildAppStatus(row, req), {
    headers: { 'Cache-Control': 'public, max-age=10' },
  });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
