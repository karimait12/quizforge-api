import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import { NotificationAnalyticsChart } from '@/components/admin/notification-charts';

export const dynamic = 'force-dynamic';

export default async function AnalyticsPage() {
  const { data: campaigns } = await supabaseAdmin.from('notification_campaigns').select('id, status, notification_type, stats, sent_at, created_at').order('created_at', { ascending: true });

  // Build daily series
  const byDay = new Map<string, { date: string; sent: number; failed: number; read: number }>();
  for (const c of campaigns ?? []) {
    const day = (c.sent_at ?? c.created_at)?.slice(0, 10);
    if (!day) continue;
    if (!byDay.has(day)) byDay.set(day, { date: day.slice(5), sent: 0, failed: 0, read: 0 });
    const row = byDay.get(day)!;
    row.sent += c.stats?.sent ?? 0;
    row.failed += c.stats?.failed ?? 0;
    row.read += c.stats?.opened ?? 0;
  }
  const series = Array.from(byDay.values());

  const totalSent = (campaigns ?? []).reduce((a: number, c: any) => a + (c.stats?.sent ?? 0), 0);
  const totalFailed = (campaigns ?? []).reduce((a: number, c: any) => a + (c.stats?.failed ?? 0), 0);
  const totalRead = (campaigns ?? []).reduce((a: number, c: any) => a + (c.stats?.opened ?? 0), 0);
  const totalClicked = (campaigns ?? []).reduce((a: number, c: any) => a + (c.stats?.clicked ?? 0), 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Analytics & reports</h1>
        <p className="mt-1 text-sm text-muted-foreground">Notification performance over time.</p>
      </div>

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ['Total sent', totalSent],
          ['Failed', totalFailed],
          ['Read', totalRead],
          ['Clicked', totalClicked],
          ['Read rate', totalSent ? `${Math.round((totalRead / totalSent) * 100)}%` : '0%'],
          ['CTR', totalSent ? `${Math.round((totalClicked / totalSent) * 100)}%` : '0%'],
          ['Campaigns', campaigns?.length ?? 0],
          ['Delivery rate', totalSent ? `${Math.round((totalSent / Math.max(1, totalSent + totalFailed)) * 100)}%` : '0%'],
        ].map(([label, value]) => (
          <div key={String(label)} className="card p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
            <p className="mt-2 text-xl font-semibold">{typeof value === 'number' ? number(value) : value}</p>
          </div>
        ))}
      </section>

      <section className="card p-5">
        <h2 className="text-base font-semibold mb-4">Daily performance</h2>
        <NotificationAnalyticsChart data={series} />
      </section>
    </div>
  );
}