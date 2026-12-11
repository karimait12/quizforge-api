import { supabaseAdmin } from '@/lib/supabase-admin';
import { updateSetting } from './actions';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const { data: settings } = await supabaseAdmin.from('platform_settings').select('*').order('key');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Platform settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Central configuration for branding, languages, notifications, and maintenance.</p>
      </div>
      <div className="grid gap-4">
        {(settings ?? []).map((setting: any) => (
          <form key={setting.key} action={updateSetting.bind(null, setting.key)} className="card p-5">
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <h2 className="font-semibold">{setting.key}</h2>
                <p className="mt-1 text-xs text-muted-foreground">JSON value</p>
              </div>
              <div className="w-full md:max-w-2xl">
                <textarea name="value" defaultValue={JSON.stringify(setting.value, null, 2)} className="input min-h-32 font-mono text-xs" />
                <button className="btn btn-primary mt-3" type="submit">Save</button>
              </div>
            </div>
          </form>
        ))}
      </div>
    </div>
  );
}