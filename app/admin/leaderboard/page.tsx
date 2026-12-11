import { supabaseAdmin } from '@/lib/supabase-admin';
import { number } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function LeaderboardPage() {
  const { data: stats } = await supabaseAdmin
    .from('user_stats')
    .select('user_id, xp, level, streak, updated_at')
    .order('xp', { ascending: false })
    .limit(50);

  const userIds = (stats ?? []).map((s: any) => s.user_id).filter(Boolean);
  const { data: profiles } = userIds.length
    ? await supabaseAdmin.from('profiles').select('id, full_name, email').in('id', userIds)
    : { data: [] as any[] };

  const profileMap = new Map((profiles ?? []).map((p: any) => [p.id, p]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Leaderboards</h1>
        <p className="mt-1 text-sm text-muted-foreground">Top learners ranked by XP and streak.</p>
      </div>
      <div className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Rank</th>
              <th>User</th>
              <th>XP</th>
              <th>Level</th>
              <th>Streak</th>
            </tr>
          </thead>
          <tbody>
            {(stats ?? []).map((s: any, i: number) => {
              const p = profileMap.get(s.user_id);
              return (
                <tr key={s.user_id}>
                  <td>{i + 1}</td>
                  <td>
                    <div className="font-medium">{p?.full_name || p?.email || s.user_id}</div>
                    <div className="text-xs text-muted-foreground">{p?.email}</div>
                  </td>
                  <td>{number(s.xp ?? 0)}</td>
                  <td>{s.level ?? 1}</td>
                  <td>{s.streak ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
