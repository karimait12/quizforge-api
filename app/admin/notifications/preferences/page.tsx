import { supabaseAdmin } from '@/lib/supabase-admin';
import { number } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function PreferencesPage() {
  const { data: prefs } = await supabaseAdmin.from('notification_preferences').select('*');
  const total = prefs?.length ?? 0;
  const pushEnabled = prefs?.filter((p: any) => p.push_enabled).length ?? 0;
  const emailEnabled = prefs?.filter((p: any) => p.email_enabled).length ?? 0;
  const promoEnabled = prefs?.filter((p: any) => p.promotional_enabled).length ?? 0;
  const learningEnabled = prefs?.filter((p: any) => p.learning_reminders).length ?? 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">User notification preferences</h1>
        <p className="mt-1 text-sm text-muted-foreground">Aggregated user preference metrics.</p>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Total preference records', total],
          ['Push enabled', pushEnabled],
          ['Email enabled', emailEnabled],
          ['Promotions enabled', promoEnabled],
          ['Learning reminders', learningEnabled],
        ].map(([label, value]) => (
          <div key={String(label)} className="card p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
            <p className="mt-2 text-xl font-semibold">{number(value as number)}</p>
          </div>
        ))}
      </section>

      <section className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Push</th>
              <th>In-app</th>
              <th>Email</th>
              <th>Promos</th>
              <th>Reminders</th>
              <th>Frequency</th>
              <th>Language</th>
            </tr>
          </thead>
          <tbody>
            {(prefs ?? []).slice(0, 100).map((p: any) => (
              <tr key={p.user_id}>
                <td className="text-xs">{p.user_id}</td>
                <td>{p.push_enabled ? 'Yes' : 'No'}</td>
                <td>{p.in_app_enabled ? 'Yes' : 'No'}</td>
                <td>{p.email_enabled ? 'Yes' : 'No'}</td>
                <td>{p.promotional_enabled ? 'Yes' : 'No'}</td>
                <td>{p.learning_reminders ? 'Yes' : 'No'}</td>
                <td>{p.reminder_frequency}</td>
                <td>{p.language}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}