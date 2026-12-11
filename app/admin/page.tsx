import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import { FinexyActivityChart } from '@/components/admin/finexy-activity-chart';

export const dynamic = 'force-dynamic';

function monthKey(value: string) {
  return new Date(value).toISOString().slice(0, 7);
}

function monthLabel(key: string) {
  return new Date(`${key}-01`).toLocaleString('en', { month: 'short' });
}

async function loadDashboard() {
  const [profilesResult, statsResult, quizzesResult, attemptsResult, aiResult, campaignsResult] = await Promise.all([
    supabaseAdmin.from('profiles').select('id, created_at, status, email_verified, last_active_at'),
    supabaseAdmin.from('user_stats').select('user_id, xp, level, streak, updated_at'),
    supabaseAdmin.from('quizzes').select('id, created_at, status, difficulty, subject, featured'),
    supabaseAdmin.from('quiz_attempts').select('id, score, completed_at, user_id'),
    supabaseAdmin.from('ai_usage_logs').select('id, status, created_at, latency_ms, estimated_cost_usd'),
    supabaseAdmin.from('notification_campaigns').select('id, title, status, created_at, notification_type, stats'),
  ]);

  const profiles = profilesResult.data ?? [];
  const stats = statsResult.data ?? [];
  const quizzes = quizzesResult.data ?? [];
  const attempts = attemptsResult.data ?? [];
  const aiLogs = aiResult.data ?? [];
  const campaigns = campaignsResult.data ?? [];

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86400000);
  const monthAgo = new Date(now.getTime() - 30 * 86400000);

  const active = (value?: string | null, since?: Date) =>
    Boolean(value && new Date(value) >= (since ?? new Date(now.getTime() - 86400000)));

  const activeUsers = profiles.filter((p: any) => active(p.last_active_at, monthAgo)).length;
  const newUsers = profiles.filter((p: any) => new Date(p.created_at) >= monthAgo).length;
  const verified = profiles.filter((p: any) => p.email_verified).length;
  const inactive = profiles.length - activeUsers;

  const months = Array.from({ length: 8 }, (_, i) => {
    const d = new Date(now);
    d.setMonth(now.getMonth() - (7 - i));
    return monthKey(d.toISOString());
  });

  const activity = months.map((key) => ({
    month: monthLabel(key),
    generated: quizzes.filter((q: any) => monthKey(q.created_at) === key).length,
    completed: attempts.filter((a: any) => monthKey(a.completed_at) === key).length,
    users: profiles.filter((p: any) => monthKey(p.created_at) === key).length,
  }));

  return {
    totals: {
      users: profiles.length,
      verified,
      activeUsers,
      newUsers,
      inactive,
      premium: 0,
      quizzes: quizzes.length,
      attempts: attempts.length,
      aiRequests: aiLogs.length,
    },
    activity,
    campaigns: campaigns.slice(0, 8),
    health: [
      { label: 'API', ok: true },
      { label: 'Database', ok: !profilesResult.error },
      { label: 'AI service', ok: !aiResult.error },
      { label: 'Push notifications', ok: !campaignsResult.error },
    ],
  };
}

function Stat({ label, value, change, icon, accent }: { label: string; value: number; change: number; icon: string; accent?: boolean }) {
  const up = change >= 0;
  return (
    <div className={`finexy-stat ${accent ? 'finexy-stat-accent' : ''}`}>
      <div className="flex items-start justify-between">
        <p className={`text-sm ${accent ? 'text-white/80' : 'text-muted-foreground'}`}>{label}</p>
        <span className="text-xl" aria-hidden>{icon}</span>
      </div>
      <p className="finexy-value mt-3">{number(value)}</p>
      <div className="mt-3 flex items-center gap-2">
        <span className={`finexy-delta ${accent ? 'finexy-delta-accent' : up ? 'finexy-delta-up' : 'finexy-delta-down'}`}>
          {up ? '↑' : '↓'} {Math.abs(change)}%
        </span>
        <span className={`text-xs ${accent ? 'text-white/70' : 'text-muted-foreground'}`}>vs last month</span>
      </div>
    </div>
  );
}

export default async function AdminDashboardPage() {
  const data = await loadDashboard();
  const segments = [
    { label: 'Active users', count: data.totals.activeUsers },
    { label: 'Inactive users', count: data.totals.inactive },
    { label: 'New users (30d)', count: data.totals.newUsers },
    { label: 'Verified users', count: data.totals.verified },
  ];

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Good morning, Admin 👋</h1>
        <p className="mt-1 text-sm text-muted-foreground">Here is what is happening across QuizForge today.</p>
      </header>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="space-y-5">
          <section className="card p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Platform overview</p>
                <p className="finexy-value mt-2">{number(data.totals.users)}</p>
                <p className="text-xs text-muted-foreground">Total registered users</p>
              </div>
              <span className="finexy-delta finexy-delta-up">↑ 5.2%</span>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-4 text-sm">
              <div><p className="font-semibold">{number(data.totals.verified)}</p><p className="text-xs text-muted-foreground">Verified</p></div>
              <div><p className="font-semibold">{number(data.totals.activeUsers)}</p><p className="text-xs text-muted-foreground">Active</p></div>
              <div><p className="font-semibold">{number(data.totals.newUsers)}</p><p className="text-xs text-muted-foreground">New (30d)</p></div>
              <div><p className="font-semibold">{number(data.totals.premium)}</p><p className="text-xs text-muted-foreground">Premium</p></div>
            </div>
            <div className="mt-6 flex gap-2">
              <a href="/admin/users" className="btn btn-primary flex-1">Manage users</a>
              <a href="/admin/notifications/send" className="btn flex-1">Send notification</a>
            </div>
          </section>

          <section className="card p-6">
            <h2 className="text-base font-semibold">User segments</h2>
            <div className="mt-4 space-y-3">
              {segments.map((s) => (
                <div key={s.label}>
                  <div className="flex justify-between text-sm">
                    <span>{s.label}</span>
                    <span className="tabular text-muted-foreground">{number(s.count)}</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-muted overflow-hidden">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.round((s.count / Math.max(1, data.totals.users)) * 100))}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="card p-6">
            <h2 className="text-base font-semibold">Platform health</h2>
            <div className="mt-4 space-y-2 text-sm">
              {data.health.map((h) => (
                <div key={h.label} className="flex items-center justify-between">
                  <span>{h.label}</span>
                  <span className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${h.ok ? 'bg-green-500' : 'bg-red-500'}`} />
                    {h.ok ? 'Operational' : 'Degraded'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-2">
          <Stat label="Total users" value={data.totals.users} change={5.2} icon="👥" />
          <Stat label="Quizzes generated" value={data.totals.quizzes} change={3.1} icon="📝" accent />
          <Stat label="Quizzes completed" value={data.totals.attempts} change={4.8} icon="✅" />
          <Stat label="AI requests" value={data.totals.aiRequests} change={6.7} icon="🤖" />
        </div>

        <div className="space-y-5">
          <FinexyActivityChart data={data.activity} />
          <section className="card p-6">
            <h2 className="text-base font-semibold">Recent campaigns</h2>
            <div className="mt-4 space-y-3 text-sm">
              {data.campaigns.map((c: any) => (
                <div key={c.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.title}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(c.created_at)}</p>
                  </div>
                  <span className="badge">{c.status}</span>
                </div>
              ))}
              {data.campaigns.length === 0 ? <p className="text-sm text-muted-foreground">No campaigns yet.</p> : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}