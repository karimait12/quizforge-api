import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function NotificationOverviewPage() {
  const [
    { data: campaigns },
    { data: deliveries },
    { data: tokens },
    { data: prefs },
  ] = await Promise.all([
    supabaseAdmin.from('notification_campaigns').select('id, status, notification_type, stats, created_at, sent_at, scheduled_at'),
    supabaseAdmin.from('notification_deliveries').select('id, status, created_at'),
    supabaseAdmin.from('push_tokens').select('id'),
    supabaseAdmin.from('notification_preferences').select('user_id'),
  ]);

  const totalSent = (campaigns ?? []).reduce((acc: number, c: any) => acc + (c.stats?.sent ?? 0), 0);
  const totalFailed = (campaigns ?? []).reduce((acc: number, c: any) => acc + (c.stats?.failed ?? 0), 0);
  const totalRecipients = (campaigns ?? []).reduce((acc: number, c: any) => acc + (c.stats?.recipients ?? 0), 0);
  const readCount = (deliveries ?? []).filter((d: any) => d.status === 'opened' || d.status === 'clicked').length;
  const clickCount = (deliveries ?? []).filter((d: any) => d.status === 'clicked').length;
  const readRate = totalSent ? Math.round((readCount / totalSent) * 100) : 0;
  const ctr = totalSent ? Math.round((clickCount / totalSent) * 100) : 0;
  const pendingScheduled = (campaigns ?? []).filter((c: any) => c.status === 'scheduled').length;
  const activeCampaigns = (campaigns ?? []).filter((c: any) => c.status === 'sending' || c.status === 'scheduled').length;

  const recent = (campaigns ?? []).slice(0, 10);

  const cards = [
    ['Total notifications sent', totalSent],
    ['Successful deliveries', totalSent - totalFailed],
    ['Failed deliveries', totalFailed],
    ['Read rate', `${readRate}%`],
    ['Click-through rate', `${ctr}%`],
    ['Pending scheduled', pendingScheduled],
    ['Active campaigns', activeCampaigns],
    ['Registered tokens', tokens?.length ?? 0],
    ['Total recipients', totalRecipients],
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notification overview</h1>
          <p className="mt-1 text-sm text-muted-foreground">Real-time notification metrics.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/admin/notifications/send" className="btn btn-primary">Send notification</Link>
          <form action={async () => { 'use server'; const { processDueCampaigns } = await import('./actions'); await processDueCampaigns(); }}>
            <button className="btn" type="submit">Process due now</button>
          </form>
        </div>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map(([label, value]) => (
          <div key={String(label)} className="card p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
            <p className="mt-2 text-2xl font-semibold">{typeof value === 'number' ? number(value) : value}</p>
          </div>
        ))}
      </section>

      <section className="card p-5">
        <h2 className="text-base font-semibold">Recent notification activity</h2>
        <div className="mt-4 space-y-3">
          {recent.map((c: any) => (
            <div key={c.id} className="flex items-center justify-between text-sm">
              <div>
                <p className="font-medium">{c.title ?? c.id}</p>
                <p className="text-xs text-muted-foreground">{c.status} • {formatDate(c.created_at)}</p>
              </div>
              <span className="badge">{c.notification_type}</span>
            </div>
          ))}
          {recent.length === 0 ? <p className="text-sm text-muted-foreground">No campaigns yet.</p> : null}
        </div>
      </section>

      <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['/admin/notifications/send', 'Send notification'],
          ['/admin/notifications/campaigns', 'Campaign management'],
          ['/admin/notifications/scheduled', 'Scheduled notifications'],
          ['/admin/notifications/history', 'Notification history'],
          ['/admin/notifications/analytics', 'Analytics & reports'],
          ['/admin/notifications/automations', 'Automated notifications'],
          ['/admin/notifications/settings', 'Notification settings'],
          ['/admin/notifications/preferences', 'User preferences'],
        ].map(([href, label]) => (
          <Link key={href} href={href} className="card p-3 text-sm font-medium hover:bg-muted">{label}</Link>
        ))}
      </section>
    </div>
  );
}