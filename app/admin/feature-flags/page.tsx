import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate } from '@/lib/utils';
import { updateFeatureFlag } from './actions';

export const dynamic = 'force-dynamic';

export default async function FeatureFlagsPage() {
  const { data: flags } = await supabaseAdmin.from('feature_flags').select('*').order('key');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Feature flags</h1>
        <p className="mt-1 text-sm text-muted-foreground">Enable, disable, and roll out features without deploying the app.</p>
      </div>
      <div className="grid gap-4">
        {(flags ?? []).map((flag: any) => (
          <form key={flag.key} action={updateFeatureFlag.bind(null, flag.key)} className="card p-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
              <div>
                <h2 className="font-semibold">{flag.name}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{flag.description}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {flag.key} · {flag.environment} · updated {formatDate(flag.updated_at)}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="enabled" defaultChecked={flag.enabled} className="h-4 w-4" />
                  Enabled
                </label>
                <input name="rollout" type="number" min={0} max={100} defaultValue={flag.rollout_percentage} className="input w-24" />
                <button className="btn btn-primary" type="submit">Save</button>
              </div>
            </div>
          </form>
        ))}
      </div>
    </div>
  );
}