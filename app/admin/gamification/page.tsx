import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import { saveGamificationConfig } from './actions';

export const dynamic = 'force-dynamic';

export default async function GamificationPage() {
  const [{ data: config }, { data: stats }, { data: achievements }, { data: leaderboard }] = await Promise.all([
    supabaseAdmin.from('gamification_config').select('*').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from('user_stats').select('user_id, xp, level, streak, total_quizzes, total_correct, total_questions').order('xp', { ascending: false }).limit(20),
    supabaseAdmin.from('user_achievements').select('badge_id, label, count: id').limit(1),
    supabaseAdmin.from('user_stats').select('user_id, xp, level, streak, profiles(full_name, email)').order('xp', { ascending: false }).limit(10),
  ]);

  const achievementCounts = await supabaseAdmin
    .from('user_achievements')
    .select('badge_id, label');

  const badgeSummary = (achievementCounts.data ?? []).reduce((map: Map<string, number>, item: any) => {
    map.set(item.badge_id, (map.get(item.badge_id) ?? 0) + 1);
    return map;
  }, new Map<string, number>());

  const totalXp = (stats ?? []).reduce((sum: number, item: any) => sum + (item.xp ?? 0), 0);
  const averageLevel = stats?.length ? Math.round((stats.reduce((sum: number, item: any) => sum + (item.level ?? 1), 0) / stats.length) * 10) / 10 : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Gamification control center</h1>
        <p className="mt-1 text-sm text-muted-foreground">Manage XP rules, levels, badges, and leaderboards.</p>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Tracked users" value={stats?.length ?? 0} />
        <Stat label="Total XP" value={number(totalXp)} />
        <Stat label="Average level" value={averageLevel} />
        <Stat label="Badge unlocks" value={number(achievementCounts.data?.length ?? 0)} />
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-base font-semibold">Configuration</h2>
          <form action={saveGamificationConfig} className="mt-4 space-y-3">
            <div>
              <label className="mb-2 block text-sm font-medium">XP rules (JSON)</label>
              <textarea name="xpRules" className="input min-h-28 font-mono text-xs" defaultValue={JSON.stringify(config?.xp_rules ?? {}, null, 2)} />
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium">Levels (JSON)</label>
              <textarea name="levels" className="input min-h-28 font-mono text-xs" defaultValue={JSON.stringify(config?.levels ?? [], null, 2)} />
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium">Achievements (JSON)</label>
              <textarea name="achievements" className="input min-h-28 font-mono text-xs" defaultValue={JSON.stringify(config?.achievements ?? [], null, 2)} />
            </div>
            <button className="btn btn-primary" type="submit">Save configuration</button>
            <p className="text-xs text-muted-foreground">
              Configuration is stored server-side. Mobile consumption can be added through a secure config endpoint.
            </p>
          </form>
        </div>

        <div className="card p-5">
          <h2 className="text-base font-semibold">Badge summary</h2>
          <div className="mt-4 space-y-2">
            {Array.from(badgeSummary.entries()).map(([badge, count]) => (
              <div key={badge} className="flex items-center justify-between text-sm">
                <span>{badge}</span>
                <span className="font-medium">{number(count)}</span>
              </div>
            ))}
            {badgeSummary.size === 0 ? <p className="text-sm text-muted-foreground">No badges unlocked yet.</p> : null}
          </div>
        </div>
      </section>

      <section className="card table-wrap">
        <h2 className="p-5 text-base font-semibold">Leaderboard</h2>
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
            {(leaderboard ?? []).map((entry: any, index: number) => (
              <tr key={entry.user_id}>
                <td>{index + 1}</td>
                <td>{entry.profiles?.full_name || entry.profiles?.email || entry.user_id}</td>
                <td>{number(entry.xp)}</td>
                <td>{entry.level}</td>
                <td>{entry.streak}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 text-2xl font-semibold">{String(value ?? '—')}</p>
    </div>
  );
}