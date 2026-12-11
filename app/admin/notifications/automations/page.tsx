import { supabaseAdmin } from '@/lib/supabase-admin';
import { toggleAutomation } from '../settings/actions';

export const dynamic = 'force-dynamic';

export default async function AutomationsPage() {
  const { data: automations } = await supabaseAdmin
    .from('notification_automations')
    .select('*')
    .order('key');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Automated notifications</h1>
        <p className="mt-1 text-sm text-muted-foreground">Activate, deactivate, and configure automated triggers.</p>
      </div>

      <section className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Key</th>
              <th>Description</th>
              <th>Enabled</th>
              <th>Config</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {(automations ?? []).map((a: any) => (
              <tr key={a.id}>
                <td className="font-medium">{a.name}</td>
                <td className="text-xs">{a.key}</td>
                <td className="text-xs text-muted-foreground">{a.description}</td>
                <td>{a.enabled ? 'On' : 'Off'}</td>
                <td className="text-xs font-mono">{JSON.stringify(a.config)}</td>
                <td>
                  <form action={toggleAutomation}>
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="enabled" value={String(!a.enabled)} />
                    <button className="btn" type="submit">{a.enabled ? 'Disable' : 'Enable'}</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}