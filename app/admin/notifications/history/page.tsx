import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ status?: string; from?: string; to?: string; q?: string }> }) {
  const sp = await searchParams;
  const status = sp.status ?? '';
  const from = sp.from ?? '';
  const to = sp.to ?? '';
  const q = sp.q ?? '';

  let query = supabaseAdmin.from('notification_campaigns').select('*').in('status', ['sent', 'failed', 'cancelled']).order('sent_at', { ascending: false });
  if (status) query = query.eq('status', status);
  if (from) query = query.gte('sent_at', new Date(from).toISOString());
  if (to) query = query.lte('sent_at', new Date(to).toISOString());
  if (q) query = query.or(`title.ilike.%${q}%,body.ilike.%${q}%`);

  const { data: campaigns } = await query.limit(100);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Notification history</h1>
        <a href="/api/admin/notifications/export" className="btn">Export CSV</a>
      </div>

      <form className="card p-4 grid gap-3 sm:grid-cols-4">
        <input name="q" defaultValue={q} className="input" placeholder="Search" />
        <select name="status" defaultValue={status} className="input">
          <option value="">All</option>
          {['sent','failed','cancelled'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <input name="from" type="date" defaultValue={from} className="input" />
        <input name="to" type="date" defaultValue={to} className="input" />
        <button className="btn" type="submit">Filter</button>
      </form>

      <section className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Type</th>
              <th>Status</th>
              <th>Recipients</th>
              <th>Sent</th>
              <th>Failed</th>
              <th>Opened</th>
              <th>Clicked</th>
              <th>Sent at</th>
              <th>Details</th>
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
                <td>{c.status}</td>
                <td>{number(c.stats?.recipients ?? 0)}</td>
                <td>{number(c.stats?.sent ?? 0)}</td>
                <td>{number(c.stats?.failed ?? 0)}</td>
                <td>{number(c.stats?.opened ?? 0)}</td>
                <td>{number(c.stats?.clicked ?? 0)}</td>
                <td>{formatDate(c.sent_at)}</td>
                <td><Link href={`/admin/notifications/campaigns/${c.id}`} className="btn">View</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}