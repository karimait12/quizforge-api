import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate } from '@/lib/utils';
import { createAdmin, updateAdminRole } from './actions';

const ROLES = ['super_admin', 'admin', 'support', 'content_manager', 'analyst'] as const;

export const dynamic = 'force-dynamic';

/** `permissions` is jsonb: rows may store an array, a JSON string, or an object map. */
function formatPermissions(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(String).filter(Boolean).join(', ');
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    try {
      return formatPermissions(JSON.parse(trimmed)) || trimmed;
    } catch {
      return trimmed;
    }
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== false && v !== null && v !== undefined && v !== 0 && v !== '')
      .map(([key, v]) => (v === true ? key : `${key}:${String(v)}`))
      .join(', ');
  }
  return '';
}

export default async function RolesPermissionsPage() {
  const { data: admins } = await supabaseAdmin
    .from('admin_users')
    .select('id, email, full_name, role, permissions, status, created_at, last_login_at')
    .order('created_at', { ascending: false });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Roles & permissions</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage administrator accounts, roles, and permission grants.
          </p>
        </div>
        <details>
          <summary className="btn cursor-pointer">+ Add administrator</summary>
          <form action={createAdmin} className="card mt-3 w-80 space-y-3 p-4">
            <div>
              <label htmlFor="new-admin-name" className="text-sm font-medium">Full name (optional)</label>
              <input id="new-admin-name" name="full_name" type="text" autoComplete="name" className="input mt-1 w-full" />
            </div>
            <div>
              <label htmlFor="new-admin-email" className="text-sm font-medium">Email *</label>
              <input id="new-admin-email" name="email" type="email" required autoComplete="email" className="input mt-1 w-full" />
            </div>
            <div>
              <label htmlFor="new-admin-password" className="text-sm font-medium">Password * (min. 8 characters)</label>
              <input id="new-admin-password" name="password" type="password" required minLength={8} autoComplete="new-password" className="input mt-1 w-full" />
            </div>
            <div>
              <label htmlFor="new-admin-role" className="text-sm font-medium">Role</label>
              <select id="new-admin-role" name="role" defaultValue="admin" className="input mt-1 w-full">
                {ROLES.map((role) => (
                  <option key={role} value={role}>{role}</option>
                ))}
              </select>
            </div>
            <button className="btn w-full" type="submit">Create administrator</button>
          </form>
        </details>
      </div>
      <div className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Administrator</th>
              <th>Role</th>
              <th>Status</th>
              <th>Last login</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(admins ?? []).map((admin: any) => (
              <tr key={admin.id}>
                <td>
                  <div className="font-medium">{admin.full_name || admin.email}</div>
                  <div className="text-xs text-muted-foreground">{admin.email}</div>
                </td>
                <td>
                  <form action={updateAdminRole.bind(null, admin.id)} className="flex items-center gap-2">
                    <select name="role" defaultValue={admin.role} className="input w-40">
                      {ROLES.map((role) => (
                        <option key={role} value={role}>{role}</option>
                      ))}
                    </select>
                    <button className="btn" type="submit">Save</button>
                  </form>
                </td>
                <td>{admin.status}</td>
                <td>{admin.last_login_at ? formatDate(admin.last_login_at) : 'Never'}</td>
                <td className="text-xs text-muted-foreground">
                  {formatPermissions(admin.permissions) || 'role defaults'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
