import { supabaseAdmin } from '@/lib/supabase-admin';
import type { AppConfigRow } from '@/lib/app-status';
import { AppStatusForm } from './app-status-form';

export const dynamic = 'force-dynamic';

export default async function AppStatusPage() {
  const { data, error } = await supabaseAdmin
    .from('app_config')
    .select('*')
    .eq('id', 1)
    .maybeSingle();

  if (error) {
    console.error('[admin/app-status] failed to read app_config', error);
  }
  const config = (error ? null : data) as AppConfigRow | null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">App status</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Launch or end maintenance mode remotely — no app build or redeploy required.
            Changes appear in installed apps within ~30 seconds.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`badge ${config?.maintenance_enabled ? 'badge-danger' : 'badge-success'}`}>
            {config?.maintenance_enabled ? 'Maintenance ON' : 'App live'}
          </span>
          {config?.min_app_version ? (
            <span className="badge badge-warning">Min version {config.min_app_version}</span>
          ) : null}
        </div>
      </div>

      <AppStatusForm
        initial={{
          maintenanceEnabled: Boolean(config?.maintenance_enabled),
          titleAr: config?.maintenance_title_ar ?? '',
          titleEn: config?.maintenance_title_en ?? '',
          titleFr: config?.maintenance_title_fr ?? '',
          messageAr: config?.maintenance_message_ar ?? '',
          messageEn: config?.maintenance_message_en ?? '',
          messageFr: config?.maintenance_message_fr ?? '',
          eta: config?.maintenance_eta ?? null,
          minAppVersion: config?.min_app_version ?? '',
          updateUrlIos: config?.update_url_ios ?? '',
          updateUrlAndroid: config?.update_url_android ?? '',
          updatedAt: config?.updated_at ?? null,
        }}
      />
    </div>
  );
}
