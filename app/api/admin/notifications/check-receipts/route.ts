import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { checkCampaignReceipts } from '@/lib/notification-campaigns';

function isScheduler(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret && req.headers.get('authorization') === `Bearer ${secret}`);
}

export async function POST(req: NextRequest) {
  if (!isScheduler(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Receipts disappear after 24 hours, so only check recent campaigns.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: campaigns, error } = await supabaseAdmin
    .from('notification_campaigns')
    .select('id')
    .in('status', ['sent', 'failed'])
    .gte('sent_at', since);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results = [];
  for (const campaign of campaigns ?? []) {
    try {
      results.push({ id: campaign.id, ...(await checkCampaignReceipts(campaign.id)) });
    } catch (error: any) {
      results.push({ id: campaign.id, error: error?.message ?? 'Unknown error' });
    }
  }

  return NextResponse.json({ checked: results.length, results });
}
