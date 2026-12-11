import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function CampaignDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { data: campaign } = await supabaseAdmin.from('notification_campaigns').select('*').eq('id', id).single();
  const { data: deliveries } = await supabaseAdmin
    .from('notification_deliveries')
    .select('*')
    .eq('campaign_id', id)
    .order('created_at', { ascending: false })
    .limit(200);

  if (!campaign) return <div>Campaign not found</div>;

  const sent = deliveries?.filter((d: any) => d.status === 'sent').length ?? 0;
  const failed = deliveries?.filter((d: any) => d.status === 'failed').length ?? 0;
  const total = deliveries?.length ?? 0;
  const deliveryPct = total ? Math.round((sent / total) * 100) : 0;
  const read = deliveries?.filter((d: any) => d.status === 'opened' || d.status === 'clicked').length ?? 0;
  const readPct = total ? Math.round((read / total) * 100) : 0;
  const clicked = deliveries?.filter((d: any) => d.status === 'clicked').length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">{campaign.title}</h1>
        <Link href="/admin/notifications/history" className="btn">Back</Link>
      </div>

      <section className="card p-5 grid gap-3 sm:grid-cols-2">
        <div><span className="text-muted-foreground text-xs">Type</span><p>{campaign.notification_type}</p></div>
        <div><span className="text-muted-foreground text-xs">Status</span><p>{campaign.status}</p></div>
        <div><span className="text-muted-foreground text-xs">Priority</span><p>{campaign.priority}</p></div>
        <div><span className="text-muted-foreground text-xs">Language</span><p>{campaign.language}</p></div>
        <div><span className="text-muted-foreground text-xs">Category</span><p>{campaign.category}</p></div>
        <div><span className="text-muted-foreground text-xs">Created</span><p>{formatDate(campaign.created_at)}</p></div>
        <div><span className="text-muted-foreground text-xs">Sent</span><p>{formatDate(campaign.sent_at)}</p></div>
        <div><span className="text-muted-foreground text-xs">Scheduled</span><p>{formatDate(campaign.scheduled_at)}</p></div>
        <div className="sm:col-span-2"><span className="text-muted-foreground text-xs">Body</span><p>{campaign.body}</p></div>
        <div className="sm:col-span-2"><span className="text-muted-foreground text-xs">Deep link</span><p>{campaign.deep_link}</p></div>
      </section>

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ['Total recipients', campaign.stats?.recipients ?? 0],
          ['Deliveries', total],
          ['Sent', sent],
          ['Failed', failed],
          ['Delivery %', `${deliveryPct}%`],
          ['Read', read],
          ['Read %', `${readPct}%`],
          ['Clicked', clicked],
        ].map(([label, value]) => (
          <div key={String(label)} className="card p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
            <p className="mt-2 text-xl font-semibold">{typeof value === 'number' ? number(value) : value}</p>
          </div>
        ))}
      </section>

      <section className="card table-wrap">
        <h2 className="p-4 text-base font-semibold">Delivery details</h2>
        <table className="data-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Channel</th>
              <th>Status</th>
              <th>Provider ID</th>
              <th>Error</th>
              <th>Sent at</th>
            </tr>
          </thead>
          <tbody>
            {(deliveries ?? []).map((d: any) => (
              <tr key={d.id}>
                <td className="text-xs">{d.user_id}</td>
                <td>{d.channel}</td>
                <td>{d.status}</td>
                <td className="text-xs">{d.provider_message_id}</td>
                <td className="text-xs text-red-500">{d.error}</td>
                <td>{formatDate(d.sent_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}