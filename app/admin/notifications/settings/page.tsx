import { supabaseAdmin } from '@/lib/supabase-admin';
import { getNotificationControls } from '@/lib/notification-settings';
import { updateControl } from './actions';

export const dynamic = 'force-dynamic';

export default async function NotificationSettingsPage() {
  const controls = await getNotificationControls();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Notification settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Global controls, rate limits, retry policy, and defaults.</p>
      </div>

      <section className="card p-5 space-y-4">
        <h2 className="text-base font-semibold">Global switch</h2>
        <form action={updateControl} className="flex items-center gap-3">
          <input type="hidden" name="key" value="globalEnabled" />
          <input type="hidden" name="value" value={String(!controls.globalEnabled)} />
          <button className="btn btn-primary" type="submit">
            {controls.globalEnabled ? 'Disable all notifications' : 'Enable all notifications'}
          </button>
          <span className="text-sm text-muted-foreground">Currently: {controls.globalEnabled ? 'Enabled' : 'Disabled'}</span>
        </form>
      </section>

      <section className="card p-5 space-y-4">
        <h2 className="text-base font-semibold">Scheduled campaigns</h2>
        <form action={updateControl} className="flex items-center gap-3">
          <input type="hidden" name="key" value="pauseScheduled" />
          <input type="hidden" name="value" value={String(!controls.pauseScheduled)} />
          <button className="btn" type="submit">
            {controls.pauseScheduled ? 'Resume scheduled' : 'Pause scheduled'}
          </button>
          <span className="text-sm text-muted-foreground">Currently: {controls.pauseScheduled ? 'Paused' : 'Running'}</span>
        </form>
      </section>

      <section className="card p-5 space-y-4">
        <h2 className="text-base font-semibold">Emergency announcement</h2>
        <form action={updateControl} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="key" value="emergencyMode" />
          <input name="value" className="input" defaultValue={JSON.stringify(controls.emergencyMode)} />
          <button className="btn" type="submit">Update emergency mode</button>
        </form>
        <p className="text-xs text-muted-foreground">{`JSON: {"enabled":true,"title":"...","body":"..."}`}</p>
      </section>

      <section className="card p-5 space-y-4">
        <h2 className="text-base font-semibold">Maintenance announcement</h2>
        <form action={updateControl} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="key" value="maintenanceMode" />
          <input name="value" className="input" defaultValue={JSON.stringify(controls.maintenanceMode)} />
          <button className="btn" type="submit">Update maintenance mode</button>
        </form>
      </section>

      <section className="card p-5 space-y-4">
        <h2 className="text-base font-semibold">Rate limit & retry policy</h2>
        <form action={updateControl} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="key" value="rateLimit" />
          <label className="text-sm">Per minute</label>
          <input name="value" className="input" defaultValue={JSON.stringify({ perMinute: controls.rateLimitPerMinute })} />
          <button className="btn" type="submit">Update rate limit</button>
        </form>
        <form action={updateControl} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="key" value="retryPolicy" />
          <input name="value" className="input" defaultValue={JSON.stringify(controls.retryPolicy)} />
          <button className="btn" type="submit">Update retry policy</button>
        </form>
      </section>

      <section className="card p-5 space-y-4">
        <h2 className="text-base font-semibold">Defaults</h2>
        <form action={updateControl} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="key" value="defaults" />
          <input name="value" className="input" defaultValue={JSON.stringify(controls.defaults)} />
          <button className="btn" type="submit">Update defaults</button>
        </form>
      </section>
    </div>
  );
}