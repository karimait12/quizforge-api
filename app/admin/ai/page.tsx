import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function AIManagementPage() {
  const [{ data: logs }, { data: byModel }] = await Promise.all([
    supabaseAdmin.from('ai_usage_logs').select('*').order('created_at', { ascending: false }).limit(50),
    supabaseAdmin.from('ai_usage_logs').select('provider, model, status'),
  ]);

  const summary = (byModel ?? []).reduce(
    (acc: Record<string, { requests: number; failures: number }>, item: any) => {
      const key = `${item.provider} / ${item.model}`;
      acc[key] = acc[key] ?? { requests: 0, failures: 0 };
      acc[key].requests += 1;
      if (item.status !== 'success') acc[key].failures += 1;
      return acc;
    },
    {} as Record<string, { requests: number; failures: number }>
  );

  const totalCost = (logs ?? []).reduce((sum: number, item: any) => sum + Number(item.estimated_cost_usd ?? 0), 0);
  const avgLatency = logs?.length ? Math.round((logs.reduce((sum: number, item: any) => sum + (item.latency_ms ?? 0), 0) / logs.length)) : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">AI management</h1>
        <p className="mt-1 text-sm text-muted-foreground">Monitor providers, models, usage, cost, and failures.</p>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Provider" value={process.env.AI_PROVIDER ?? 'gemini'} />
        <Stat label="Model" value={process.env.AI_MODEL ?? 'not configured'} />
        <Stat label="AI requests" value={number(logs?.length ?? 0)} />
        <Stat label="Estimated cost" value={`$${totalCost.toFixed(4)}`} />
        <Stat label="Average latency" value={`${avgLatency} ms`} />
        <Stat label="Failures" value={number((logs ?? []).filter((item: any) => item.status !== 'success').length)} />
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-base font-semibold">Model usage</h2>
          <div className="mt-4 space-y-3">
            {Object.entries(summary).map(([key, value]) => {
              const item = value as { requests: number; failures: number };
              return (
                <div key={key} className="flex items-center justify-between text-sm">
                  <span>{key}</span>
                  <span className="text-muted-foreground">{item.requests} requests · {item.failures} failures</span>
                </div>
              );
            })}
            {Object.keys(summary).length === 0 ? <p className="text-sm text-muted-foreground">No AI usage logged yet.</p> : null}
          </div>
        </div>

        <div className="card p-5">
          <h2 className="text-base font-semibold">Configuration notes</h2>
          <div className="mt-4 space-y-2 text-sm text-muted-foreground">
            <p>Provider and model are currently controlled by backend environment variables.</p>
            <p>API keys remain server-side and are never exposed to the browser.</p>
            <p>Feature flags can disable AI quiz generation without redeploying the mobile app.</p>
          </div>
        </div>
      </section>

      <div className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>User</th>
              <th>Provider / Model</th>
              <th>Type</th>
              <th>Tokens</th>
              <th>Latency</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(logs ?? []).map((log: any) => (
              <tr key={log.id}>
                <td>{formatDate(log.created_at)}</td>
                <td className="text-xs">{log.user_id}</td>
                <td>{log.provider} / {log.model}</td>
                <td>{log.request_type}</td>
                <td>{log.tokens_input} / {log.tokens_output}</td>
                <td>{log.latency_ms} ms</td>
                <td>{log.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 text-lg font-semibold">{String(value ?? '-')}</p>
    </div>
  );
}