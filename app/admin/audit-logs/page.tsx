import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function AuditLogsPage() {
  const { data: logs } = await supabaseAdmin
    .from('admin_audit_logs')
    .select('*, admin_users(email, full_name)')
    .order('created_at', { ascending: false })
    .limit(100);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit logs</h1>
        <p className="mt-1 text-sm text-muted-foreground">Protected record of administrative actions.</p>
      </div>
      <div className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Administrator</th>
              <th>Action</th>
              <th>Target</th>
              <th>Metadata</th>
            </tr>
          </thead>
          <tbody>
            {(logs ?? []).map((log: any) => (
              <tr key={log.id}>
                <td>{formatDate(log.created_at)}</td>
                <td>{log.admin_users?.full_name || log.admin_users?.email || log.admin_user_id}</td>
                <td>{log.action}</td>
                <td>{log.target_type}: {log.target_id}</td>
                <td className="max-w-md truncate text-xs text-muted-foreground">{JSON.stringify(log.metadata)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}