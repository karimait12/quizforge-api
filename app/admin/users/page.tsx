import Link from 'next/link';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';

export const dynamic = 'force-dynamic';

type SearchParams = {
  q?: string;
  status?: string;
  page?: string;
};

export default async function UsersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const q = params.q?.trim() ?? '';
  const status = params.status?.trim() ?? '';
  const page = Math.max(1, Number(params.page ?? '1'));
  const pageSize = 25;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabaseAdmin
    .from('profiles')
    .select('id, full_name, email, avatar_url, created_at, status, email_verified, last_active_at, leaderboard_opt_out, preferred_language', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to);

  if (q) query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
  if (status && status !== 'all') query = query.eq('status', status);

  const { data: profiles, count, error } = await query;
  const userIds = (profiles ?? []).map((profile: any) => profile.id);

  const [{ data: stats }, { data: subscriptions }] = await Promise.all([
    userIds.length
      ? supabaseAdmin.from('user_stats').select('user_id, xp, level, streak, total_quizzes, total_questions, total_correct, updated_at').in('user_id', userIds)
      : Promise.resolve({ data: [] }),
    userIds.length
      ? supabaseAdmin.from('subscriptions').select('user_id, plan, status, current_period_end').in('user_id', userIds)
      : Promise.resolve({ data: [] }),
  ]);

  const statsMap = new Map((stats ?? []).map((item: any) => [item.user_id, item]));
  const subscriptionMap = new Map((subscriptions ?? []).map((item: any) => [item.user_id, item]));
  const totalPages = Math.max(1, Math.ceil((count ?? 0) / pageSize));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Search, inspect, suspend, and manage learner accounts.
          </p>
        </div>
        <form className="flex flex-col gap-2 sm:flex-row" method="get">
          <input name="q" defaultValue={q} placeholder="Search name or email" className="input sm:w-72" />
          <select name="status" defaultValue={status || 'all'} className="input sm:w-40">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="deleted">Deleted</option>
          </select>
          <button type="submit" className="btn btn-primary">Filter</button>
        </form>
      </div>

      <div className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Status</th>
              <th>XP / Level</th>
              <th>Streak</th>
              <th>Subscription</th>
              <th>Last active</th>
              <th>Registered</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(profiles ?? []).map((profile: any) => {
              const stat = statsMap.get(profile.id);
              const subscription = subscriptionMap.get(profile.id);
              return (
                <tr key={profile.id}>
                  <td>
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                        {(profile.full_name || profile.email || '?').slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <p className="font-medium">{profile.full_name || 'Unnamed user'}</p>
                        <p className="text-xs text-muted-foreground">{profile.email}</p>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={`badge ${profile.status === 'active' ? 'badge-success' : profile.status === 'suspended' ? 'badge-warning' : 'badge-danger'}`}>
                      {profile.status}
                    </span>
                  </td>
                  <td>{number(stat?.xp)} / {stat?.level ?? 1}</td>
                  <td>{stat?.streak ?? 0}</td>
                  <td>{subscription?.plan ?? 'free'} · {subscription?.status ?? 'active'}</td>
                  <td>{formatDate(profile.last_active_at ?? stat?.updated_at)}</td>
                  <td>{formatDate(profile.created_at)}</td>
                  <td>
                    <Link href={`/admin/users/${profile.id}`} className="btn">View</Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {error ? <p className="p-4 text-sm text-destructive">{error.message}</p> : null}
      </div>

      <div className="flex items-center justify-between text-sm">
        <p className="text-muted-foreground">
          {number(count)} users · page {page} of {totalPages}
        </p>
        <div className="flex gap-2">
          {page > 1 ? <Link href={`/admin/users?page=${page - 1}&q=${encodeURIComponent(q)}&status=${status || 'all'}`} className="btn">Previous</Link> : null}
          {page < totalPages ? <Link href={`/admin/users?page=${page + 1}&q=${encodeURIComponent(q)}&status=${status || 'all'}`} className="btn">Next</Link> : null}
        </div>
      </div>
    </div>
  );
}