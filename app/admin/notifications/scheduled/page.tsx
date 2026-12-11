import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function ScheduledPage() {
  const { data: campaigns } = await supabaseAdmin
    .from('notification_campaigns')
    .select('*')
    .eq('status', 'scheduled')
    .order('scheduled_at', { ascending: true });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Scheduled notifications</h1>
        <Link href="/admin/notifications/send" className="btn btn-primary">Schedule new</Link>
      </div>
      <section className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Type</th>
              <th>Audience</th>
              <th>Scheduled at</th>
              <th>Recurrence</th>
              <th>Paused</th>
            </tr>
          </thead>
          <tbody>
            {(campaigns ?? []).map((c: any) => (
              <tr key={c.id}>
                <td>
                  <p className="font-medium">{c.title}</p>
                  <p className="text-xs text-muted-foreground">{c.body}</p>
                </td>
                <td>{c.notification_type}</td>
                <td className="text-xs">{c.audience?.type ?? 'all'}</td>
                <td>{formatDate(c.scheduled_at)}</td>
                <td>{c.recurrence || 'none'}</td>
                <td>{c.paused ? 'Yes' : 'No'}</td>
              </tr>
            ))}
            {(campaigns ?? []).length === 0 ? <tr><td colSpan={6} className="text-sm text-muted-foreground">No scheduled campaigns.</td></tr> : null}
          </tbody>
        </table>
      </section>
    </div>
  );
}