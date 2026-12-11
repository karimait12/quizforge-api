import { supabaseAdmin } from '@/lib/supabase-admin';
import { number } from '@/lib/utils';
import { UserGrowthChart, QuizGenerationChart } from '@/components/admin/charts';

export const dynamic = 'force-dynamic';

type SearchParams = { from?: string; to?: string };

function dayKey(value: string) {
  return new Date(value).toISOString().slice(0, 10);
}

function startOfDayIso(date: Date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function endOfDayIso(date: Date) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

function parseRange(searchParams: SearchParams) {
  const now = new Date();
  const to = searchParams.to ? new Date(searchParams.to) : now;
  const from = searchParams.from ? new Date(searchParams.from) : new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
  const safeFrom = Number.isNaN(from.getTime()) ? new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000) : from;
  const safeTo = Number.isNaN(to.getTime()) ? now : to;
  return { from: safeFrom, to: safeTo, fromIso: startOfDayIso(safeFrom), toIso: endOfDayIso(safeTo) };
}

function daysBetween(from: Date, to: Date) {
  const result: string[] = [];
  const cursor = new Date(from);
  cursor.setHours(0, 0, 0, 0);
  const end = new Date(to);
  end.setHours(0, 0, 0, 0);
  while (cursor <= end) {
    result.push(cursor.toISOString().slice(0, 10));
    cursor.setDate(cursor.getDate() + 1);
  }
  return result.slice(-90);
}

function pct(part: number, total: number) {
  if (!total) return '0%';
  return `${Math.round((part / total) * 100)}%`;
}

async function safe<T>(promise: PromiseLike<T>, fallback: T): Promise<T> {
  try {
    return await promise;
  } catch {
    return fallback;
  }
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams>;
}) {
  const sp = (await searchParams) ?? {};
  const range = parseRange(sp);
  const days = daysBetween(range.from, range.to);
  const dayStart = days[0];
  const dayEnd = days[days.length - 1];
  const now = new Date();
  const dauSince = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const mauSince = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [
    profilesRes,
    quizzesRes,
    attemptsRes,
    analyticsRes,
    onboardingEventsRes,
    userEventsRes,
    dauRes,
    mauRes,
    platformRes,
  ] = await Promise.all([
    safe(supabaseAdmin.from('profiles').select('id, created_at').gte('created_at', range.fromIso).lte('created_at', range.toIso), { data: [] as any[] } as any),
    safe(supabaseAdmin.from('quizzes').select('id, subject, created_at').gte('created_at', range.fromIso).lte('created_at', range.toIso), { data: [] as any[] } as any),
    safe(supabaseAdmin.from('quiz_attempts').select('id, score, completed_at, user_id').gte('completed_at', range.fromIso).lte('completed_at', range.toIso), { data: [] as any[] } as any),
    safe(supabaseAdmin.from('user_analytics').select('user_id, acquisition_source, acquisition_details, platform, first_seen_at, onboarding_completed_at, onboarding_last_step, last_seen_at, created_at'), { data: [] as any[] } as any),
    safe(supabaseAdmin.from('onboarding_events').select('event_name, step_name, created_at').gte('created_at', range.fromIso).lte('created_at', range.toIso), { data: [] as any[] } as any),
    safe(supabaseAdmin.from('user_events').select('event_name, platform, created_at, user_id').gte('created_at', range.fromIso).lte('created_at', range.toIso).limit(5000), { data: [] as any[] } as any),
    safe(supabaseAdmin.from('user_events').select('user_id').gte('created_at', dauSince).limit(10000), { data: [] as any[] } as any),
    safe(supabaseAdmin.from('user_events').select('user_id').gte('created_at', mauSince).limit(50000), { data: [] as any[] } as any),
    safe(supabaseAdmin.from('user_analytics').select('platform'), { data: [] as any[] } as any),
  ]);

  const profiles = (profilesRes.data ?? []) as any[];
  const quizzes = (quizzesRes.data ?? []) as any[];
  const attempts = (attemptsRes.data ?? []) as any[];
  const analytics = (analyticsRes.data ?? []) as any[];
  const onboardingEvents = (onboardingEventsRes.data ?? []) as any[];
  const userEvents = (userEventsRes.data ?? []) as any[];

  const totalUsers = analytics.length;
  const acquisitionCounts = new Map<string, number>();
  for (const row of analytics) {
    const source = row.acquisition_source || 'unknown';
    acquisitionCounts.set(source, (acquisitionCounts.get(source) ?? 0) + 1);
  }
  const acquisitionRows = Array.from(acquisitionCounts.entries())
    .map(([source, count]) => ({ source, count, percent: pct(count, totalUsers || 1) }))
    .sort((a, b) => b.count - a.count);

  const onboardingCompleted = analytics.filter((r) => !!r.onboarding_completed_at).length;
  const onboardingStarted = analytics.filter((r) => !!r.onboarding_started_at || !!r.first_seen_at).length;
  const onboardingRate = pct(onboardingCompleted, onboardingStarted || totalUsers || 1);
  const abandonmentRate = pct(Math.max((onboardingStarted || totalUsers || 0) - onboardingCompleted, 0), onboardingStarted || totalUsers || 1);

  const abandonedStepCounts = new Map<string, number>();
  for (const row of analytics) {
    if (!row.onboarding_completed_at) {
      const step = row.onboarding_last_step || 'unknown';
      abandonedStepCounts.set(step, (abandonedStepCounts.get(step) ?? 0) + 1);
    }
  }
  const abandonedSteps = Array.from(abandonedStepCounts.entries())
    .map(([step, count]) => ({ step, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const registrationSeries = days.map((day) => ({
    date: day.slice(5),
    users: profiles.filter((p) => dayKey(p.created_at) === day).length,
  }));
  const quizSeries = days.map((day) => ({
    date: day.slice(5),
    quizzes: quizzes.filter((q) => dayKey(q.created_at) === day).length,
  }));

  const dau = new Set(((dauRes.data ?? []) as any[]).map((r) => r.user_id).filter(Boolean)).size;
  const mau = new Set(((mauRes.data ?? []) as any[]).map((r) => r.user_id).filter(Boolean)).size;

  const platformCounts = new Map<string, number>();
  for (const row of (platformRes.data ?? []) as any[]) {
    const p = row.platform || 'unknown';
    platformCounts.set(p, (platformCounts.get(p) ?? 0) + 1);
  }
  const platformRows = Array.from(platformCounts.entries())
    .map(([platform, count]) => ({ platform, count, percent: pct(count, totalUsers || 1) }))
    .sort((a, b) => b.count - a.count);

  const firstLaunches = analytics.filter((r) => r.first_seen_at && dayKey(r.first_seen_at) >= dayStart && dayKey(r.first_seen_at) <= dayEnd).length;
  const avgScore = attempts.length ? Math.round(attempts.reduce((s: number, a: any) => s + (a.score ?? 0), 0) / attempts.length) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Analytics & reporting</h1>
          <p className="mt-1 text-sm text-muted-foreground">User acquisition, onboarding, engagement, and learning trends.</p>
        </div>
        <form className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted-foreground">
            From
            <input type="date" name="from" defaultValue={dayStart} className="mt-1 block rounded-md border px-2 py-1 text-sm text-foreground" />
          </label>
          <label className="text-xs text-muted-foreground">
            To
            <input type="date" name="to" defaultValue={dayEnd} className="mt-1 block rounded-md border px-2 py-1 text-sm text-foreground" />
          </label>
          <button type="submit" className="rounded-md border px-3 py-2 text-sm font-medium">Apply</button>
        </form>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total registered users" value={number(totalUsers)} />
        <Stat label="New users (range)" value={number(profiles.length)} />
        <Stat label="First app launches" value={number(firstLaunches)} />
        <Stat label="Average quiz score" value={`${avgScore}%`} />
        <Stat label="Daily active users (24h)" value={number(dau)} />
        <Stat label="Monthly active users (30d)" value={number(mau)} />
        <Stat label="Onboarding completion" value={onboardingRate} />
        <Stat label="Onboarding abandonment" value={abandonmentRate} />
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <ChartCard title="New users over time" subtitle="Daily registrations in selected range">
          <UserGrowthChart data={registrationSeries} />
        </ChartCard>

        <ChartCard title="Quiz generation" subtitle="Daily generated quizzes in selected range">
          <QuizGenerationChart data={quizSeries} />
        </ChartCard>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-base font-semibold">Acquisition sources</h2>
          <p className="mt-1 text-xs text-muted-foreground">First-touch source (original source preserved).</p>
          <div className="mt-4 space-y-3">
            {acquisitionRows.length === 0 ? <p className="text-sm text-muted-foreground">No acquisition data yet.</p> : null}
            {acquisitionRows.map((row) => (
              <div key={row.source} className="flex items-center justify-between gap-4 text-sm">
                <span className="capitalize">{row.source.replace(/_/g, ' ')}</span>
                <span className="font-medium">{number(row.count)} <span className="text-muted-foreground">({row.percent})</span></span>
              </div>
            ))}
          </div>
        </div>

        <div className="card p-5">
          <h2 className="text-base font-semibold">Onboarding funnel</h2>
          <p className="mt-1 text-xs text-muted-foreground">Completion and abandonment from real analytics rows.</p>
          <div className="mt-4 space-y-3 text-sm">
            <Row label="Users started / known" value={number(onboardingStarted || totalUsers)} />
            <Row label="Completed onboarding" value={number(onboardingCompleted)} />
            <Row label="Completion rate" value={onboardingRate} />
            <Row label="Abandonment rate" value={abandonmentRate} />
          </div>
          <h3 className="mt-5 text-sm font-semibold">Most abandoned steps</h3>
          <div className="mt-3 space-y-2">
            {abandonedSteps.length === 0 ? <p className="text-sm text-muted-foreground">No abandoned steps yet.</p> : null}
            {abandonedSteps.map((row) => (
              <div key={row.step} className="flex items-center justify-between text-sm">
                <span className="capitalize">{row.step.replace(/_/g, ' ')}</span>
                <span className="font-medium">{number(row.count)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-base font-semibold">Platform distribution</h2>
          <div className="mt-4 space-y-3">
            {platformRows.length === 0 ? <p className="text-sm text-muted-foreground">No platform data yet.</p> : null}
            {platformRows.map((row) => (
              <div key={row.platform} className="flex items-center justify-between text-sm">
                <span className="capitalize">{row.platform}</span>
                <span className="font-medium">{number(row.count)} <span className="text-muted-foreground">({row.percent})</span></span>
              </div>
            ))}
          </div>
        </div>

        <div className="card p-5">
          <h2 className="text-base font-semibold">Tracked events (range)</h2>
          <p className="mt-1 text-xs text-muted-foreground">Real event rows from `user_events` / `onboarding_events`.</p>
          <div className="mt-4 space-y-3 text-sm">
            <Row label="Onboarding events" value={number(onboardingEvents.length)} />
            <Row label="Product events" value={number(userEvents.length)} />
            <Row label="Quiz attempts" value={number(attempts.length)} />
            <Row label="Quizzes created" value={number(quizzes.length)} />
          </div>
        </div>
      </section>
    </div>
  );
}

function ChartCard({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="card p-5">
      <div className="mb-4">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
      {children}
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

function Row({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{String(value ?? '—')}</span>
    </div>
  );
}
