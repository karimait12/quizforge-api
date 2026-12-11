import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function SubscriptionsPage() {
  const { data: subscriptions } = await supabaseAdmin
    .from('subscriptions')
    .select('*, profiles(email, full_name)')
    .order('created_at', { ascending: false })
    .limit(100);

  const summary = (subscriptions ?? []).reduce(
    (acc: any, item: any) => {
      acc[item.plan ?? 'free'] = (acc[item.plan ?? 'free'] ?? 0) + 1;
      acc[item.status ?? 'active'] = (acc[item.status ?? 'active'] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Subscriptions & billing</h1>
        <p className="mt-1 text-sm text-muted-foreground">Inspect subscription state and support authorized account changes.</p>
      </div>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Object.entries(summary).map(([key, value]) => (
          <div key={key} className="card p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{key}</p>
            <p className="mt-2 text-2xl font-semibold">{number(value as number)}</p>
          </div>
        ))}
      </section>
      <div className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Plan</th>
              <th>Status</th>
              <th>Period start</th>
              <th>Period end</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {(subscriptions ?? []).map((subscription: any) => (
              <tr key={subscription.id}>
                <td>{subscription.profiles?.full_name || subscription.profiles?.email || subscription.user_id}</td>
                <td>{subscription.plan}</td>
                <td>{subscription.status}</td>
                <td>{formatDate(subscription.current_period_start)}</td>
                <td>{formatDate(subscription.current_period_end)}</td>
                <td>{formatDate(subscription.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}