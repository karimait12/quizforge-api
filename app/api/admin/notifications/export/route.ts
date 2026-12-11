import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function GET(req: NextRequest) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, 'notifications:read')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const { data } = await supabaseAdmin.from('notification_campaigns').select('*').order('created_at', { ascending: false });
  const header = ['id','title','type','status','priority','language','category','recipients','sent','failed','opened','clicked','created_at','sent_at','scheduled_at'];
  const rows = (data ?? []).map((c: any) => [
    c.id, c.title, c.notification_type, c.status, c.priority, c.language, c.category,
    c.stats?.recipients ?? 0, c.stats?.sent ?? 0, c.stats?.failed ?? 0, c.stats?.opened ?? 0, c.stats?.clicked ?? 0,
    c.created_at, c.sent_at, c.scheduled_at,
  ].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
  const csv = [header.join(','), ...rows].join('\n');
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv',
      'Content-Disposition': 'attachment; filename="notifications.csv"',
    },
  });
}