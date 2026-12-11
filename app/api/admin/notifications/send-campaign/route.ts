import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { sendCampaign } from '@/lib/notification-campaigns';

export async function POST(req: NextRequest) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, 'notifications:write')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const campaignId = String(body?.campaignId ?? '').trim();
  if (!campaignId) return NextResponse.json({ error: 'campaignId required' }, { status: 400 });
  try {
    const stats = await sendCampaign(campaignId);
    return NextResponse.json({ ok: true, stats });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message ?? String(error) }, { status: 500 });
  }
}