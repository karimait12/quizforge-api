import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import Link from 'next/link';
import { sendCampaign, cancelCampaign, duplicateCampaign, deleteCampaign, retryFailed, pauseCampaignAction, resumeCampaignAction } from '../actions';

export const dynamic = 'force-dynamic';

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; type?: string; page?: string }> }) {
  const sp = await searchParams;
  const q = sp.q ?? '';
  const status = sp.status ?? '';
  const type = sp.type ?? '';
  const page = Math.max(1, Number(sp.page ?? 1));
  const pageSize = 20;

  let query = supabaseAdmin.from('notification_campaigns').select('*', { count: 'exact' }).order('created_at', { ascending: false });
  if (status) query = query.eq('status', status);
  if (type) query = query.eq('notification_type', type);
  if (q) query = query.or(`title.ilike.%${q}%,body.ilike.%${q}%`);

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const { data: campaigns, count } = await query.range(from, to);

  const totalPages = Math.ceil((count ?? 0) / pageSize);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Campaign management</h1>
        <Link href="/admin/notifications/send" className="btn btn-primary">New campaign</Link>
      </div>

      <form className="card p-4 grid gap-3 sm:grid-cols-4">
        <input name="q" defaultValue={q} className="input" placeholder="Search title/body" />
        <select name="status" defaultValue={status} className="input">
          <option value="">All statuses</option>
          {['draft','scheduled','sending','sent','failed','cancelled'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <select name="type" defaultValue={type} className="input">
          <option value="">All types</option>
          {['push','in_app','email'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <button className="btn" type="submit">Filter</button>
      </form>

      <section className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Type</th>
              <th>Audience</th>
              <th>Status</th>
              <th>Stats</th>
              <th>Scheduled</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(campaigns ?? []).map((campaign: any) => (
              <tr key={campaign.id}>
                <td>
                  <p className="font-medium">{campaign.title}</p>
                  <p className="text-xs text-muted-foreground">{campaign.body}</p>
                </td>
                <td>{campaign.notification_type}</td>
                <td className="text-xs text-muted-foreground">{campaign.audience?.type ?? 'all'}</td>
                <td>{campaign.status}{campaign.paused ? ' (paused)' : ''}</td>
                <td className="text-xs">
                  R: {campaign.stats?.recipients ?? 0} E: {campaign.stats?.eligible ?? 0} T: {campaign.stats?.tokens ?? 0} S: {campaign.stats?.sent ?? 0} F: {campaign.stats?.failed ?? 0} NT: {campaign.stats?.noTokens ?? 0}
                  {campaign.stats?.error ? <p className="text-red-500">{String(campaign.stats.error)}</p> : null}
                </td>
                <td>{formatDate(campaign.scheduled_at)}</td>
                <td>
                  <div className="flex flex-wrap gap-2">
                    {['draft', 'scheduled', 'failed'].includes(campaign.status) ? (
                      <form action={async () => { 'use server'; await sendCampaign(campaign.id); }}>
                        <button className="btn btn-primary" type="submit">Send</button>
                      </form>
                    ) : null}
                    {campaign.status === 'scheduled' ? (
                      campaign.paused ? (
                        <form action={async () => { 'use server'; await resumeCampaignAction(campaign.id); }}>
                          <button className="btn" type="submit">Resume</button>
                        </form>
                      ) : (
                        <form action={async () => { 'use server'; await pauseCampaignAction(campaign.id); }}>
                          <button className="btn" type="submit">Pause</button>
                        </form>
                      )
                    ) : null}
                    {['draft', 'scheduled'].includes(campaign.status) ? (
                      <form action={async () => { 'use server'; await cancelCampaign(campaign.id); }}>
                        <button className="btn" type="submit">Cancel</button>
                      </form>
                    ) : null}
                    {campaign.status === 'failed' ? (
                      <form action={async () => { 'use server'; await retryFailed(campaign.id); }}>
                        <button className="btn" type="submit">Retry</button>
                      </form>
                    ) : null}
                    <form action={async () => { 'use server'; await duplicateCampaign(campaign.id); }}>
                      <button className="btn" type="submit">Duplicate</button>
                    </form>
                    <form action={async () => { 'use server'; await deleteCampaign(campaign.id); }}>
                      <button className="btn" type="submit">Delete</button>
                    </form>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="flex items-center justify-between text-sm">
        <span>Page {page} of {totalPages || 1} ({count ?? 0} total)</span>
        <div className="flex gap-2">
          {page > 1 ? <Link href={`/admin/notifications/campaigns?page=${page-1}&q=${q}&status=${status}&type=${type}`} className="btn">Prev</Link> : null}
          {page < totalPages ? <Link href={`/admin/notifications/campaigns?page=${page+1}&q=${q}&status=${status}&type=${type}`} className="btn">Next</Link> : null}
        </div>
      </div>
    </div>
  );
}