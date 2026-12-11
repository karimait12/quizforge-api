import { redirect } from 'next/navigation';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { getProviderNames, hasProviderCredentials } from '@/lib/ai/provider';
import { AIProviderTests } from './ai-provider-tests';

export const dynamic = 'force-dynamic';

type HealthStatus = 'healthy' | 'unhealthy' | 'configured' | 'missing' | 'not configured';

export default async function SystemHealthPage() {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, 'settings:read')) {
    redirect('/admin');
  }

  let databaseHealthy = true;
  try {
    const { error } = await supabaseAdmin
      .from('profiles')
      .select('id', { count: 'exact', head: true });
    if (error) throw error;
  } catch (error) {
    databaseHealthy = false;
    console.error('Admin system health database check failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  }

  const providers = getProviderNames().map((name) => ({
    name,
    ready: hasProviderCredentials(name),
  }));
  const hasReadyProvider = providers.some((provider) => provider.ready);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">System health &amp; monitoring</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Check core services and test the configured AI providers.
        </p>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <HealthCard
          label="Database"
          status={databaseHealthy ? 'healthy' : 'unhealthy'}
          detail={databaseHealthy ? 'Supabase query succeeded.' : 'Supabase query failed. Check server logs.'}
        />
        <HealthCard
          label="AI providers"
          status={hasReadyProvider ? 'configured' : 'missing'}
          detail={
            providers.length
              ? `${providers.filter((provider) => provider.ready).length} of ${providers.length} configured`
              : 'No providers selected'
          }
        />
        <HealthCard
          label="Supabase URL"
          status={process.env.SUPABASE_URL ? 'configured' : 'missing'}
          detail={process.env.SUPABASE_URL ? 'Server URL is present.' : 'Server URL is missing.'}
        />
        <HealthCard
          label="Sentry"
          status={process.env.SENTRY_DSN ? 'configured' : 'not configured'}
          detail={process.env.SENTRY_DSN ? 'DSN is present.' : 'Optional; no DSN configured.'}
        />
      </section>

      <section className="card p-5">
        <div>
          <h2 className="text-base font-semibold">Configured AI providers</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Provider order comes from AI_PROVIDERS. Credentials remain server-side.
          </p>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {providers.map((provider) => (
            <div key={provider.name} className="rounded-lg border p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="font-medium capitalize">{provider.name}</p>
                <p
                  className={`text-sm font-semibold ${
                    provider.ready ? 'text-green-600' : 'text-destructive'
                  }`}
                >
                  {provider.ready ? 'Configured' : 'Credentials missing'}
                </p>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {provider.ready
                  ? 'Ready for a live test.'
                  : 'Add the required server-side credentials and model settings.'}
              </p>
            </div>
          ))}
          {providers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No providers are configured. Set AI_PROVIDERS in the backend environment.
            </p>
          ) : null}
        </div>
      </section>

      <AIProviderTests canTest={hasPermission(session, 'ai:write')} />

      <section className="card p-5">
        <h2 className="text-base font-semibold">Operational links</h2>
        <div className="mt-4 space-y-2 text-sm">
          <a className="block text-primary hover:underline" href="https://sentry.io" target="_blank" rel="noreferrer">Sentry dashboard</a>
          <a className="block text-primary hover:underline" href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">Supabase dashboard</a>
          <a className="block text-primary hover:underline" href="https://expo.dev" target="_blank" rel="noreferrer">Expo / EAS dashboard</a>
        </div>
      </section>
    </div>
  );
}

function HealthCard({
  label,
  status,
  detail,
}: {
  label: string;
  status: HealthStatus;
  detail: string;
}) {
  const statusColor =
    status === 'healthy' || status === 'configured'
      ? 'text-green-600'
      : status === 'unhealthy' || status === 'missing'
        ? 'text-destructive'
        : 'text-muted-foreground';

  return (
    <div className="card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-2 text-lg font-semibold ${statusColor}`}>{status}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}
