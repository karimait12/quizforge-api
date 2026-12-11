import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser, supabaseAdmin } from '@/lib/supabase-admin';

export async function GET(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const userClient = supabaseForUser(token);
  const { data: userData } = await userClient.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const period = searchParams.get('period') ?? 'all'; // all | weekly | monthly
  const page = Math.max(1, Number(searchParams.get('page') ?? '1'));
  const pageSize = Math.min(50, Math.max(1, Number(searchParams.get('pageSize') ?? '20')));

  let since: string | null = null;
  const now = new Date();
  if (period === 'weekly') {
    const d = new Date(now); d.setDate(d.getDate() - 7); since = d.toISOString();
  } else if (period === 'monthly') {
    const d = new Date(now); d.setDate(d.getDate() - 30); since = d.toISOString();
  }

  // Fast path: SQL aggregation (migration 0021). Falls back to the legacy
  // in-memory aggregation below when the RPC is unavailable.
  const rpcOffset = (page - 1) * pageSize;
  const { data: pageRows, error: rpcError } = await supabaseAdmin.rpc('leaderboard_page', {
    p_since: since,
    p_offset: rpcOffset,
    p_limit: pageSize,
  });
  if (!rpcError && Array.isArray(pageRows) && pageRows.length > 0) {
    const rows = pageRows as Record<string, unknown>[];
    const ids = rows.map((row) => String(row.user_id));
    const { data: pageProfiles } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, email, avatar_url')
      .in('id', ids);
    const profileById = new Map((pageProfiles ?? []).map((p: any) => [p.id, p]));
    return NextResponse.json({
      period,
      page,
      pageSize,
      total: Number(rows[0]?.total_count ?? 0),
      entries: rows.map((row, i) => {
        const profile = profileById.get(String(row.user_id));
        return {
          rank: rpcOffset + i + 1,
          userId: String(row.user_id),
          name: profile?.full_name || profile?.email || 'Learner',
          avatarUrl: profile?.avatar_url ?? null,
          avgScore: Math.round(Number(row.avg_score ?? 0)),
          attempts: Number(row.attempts ?? 0),
          xp: Number(row.xp ?? 0),
          level: Number(row.level ?? 1),
        };
      }),
    });
  }

  // Aggregate attempts per user (legacy fallback)
  let q = supabaseAdmin.from('quiz_attempts').select('user_id, score, completed_at');
  if (since) q = q.gte('completed_at', since);
  const { data: attempts, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const agg = new Map<string, { userId: string; totalScore: number; n: number }>();
  for (const a of attempts ?? []) {
    const cur = agg.get(a.user_id) ?? { userId: a.user_id, totalScore: 0, n: 0 };
    cur.totalScore += a.score ?? 0;
    cur.n += 1;
    agg.set(a.user_id, cur);
  }

  // Fetch profiles for names/avatar/opt-out
  const userIds = Array.from(agg.keys());
  const { data: profiles } = await supabaseAdmin
    .from('profiles')
    .select('id, full_name, email, avatar_url, leaderboard_opt_out')
    .in('id', userIds.length ? userIds : ['00000000-0000-0000-0000-000000000000']);

  const profileMap = new Map((profiles ?? []).map((p: any) => [p.id, p]));
  const rows = Array.from(agg.values())
    .filter((r) => !profileMap.get(r.userId)?.leaderboard_opt_out)
    .map((r) => {
      const p = profileMap.get(r.userId);
      return {
        userId: r.userId,
        name: p?.full_name || p?.email || 'Learner',
        avatarUrl: p?.avatar_url ?? null,
        avgScore: r.n ? Math.round(r.totalScore / r.n) : 0,
        attempts: r.n,
      };
    })
    .sort((a, b) => b.avgScore - a.avgScore || b.attempts - a.attempts);

  // XP from user_stats
  const { data: stats } = await supabaseAdmin.from('user_stats').select('user_id, xp, level').in('user_id', userIds.length ? userIds : ['00000000-0000-0000-0000-000000000000']);
  const statsMap = new Map((stats ?? []).map((s: any) => [s.user_id, s]));
  const enriched = rows.map((r) => ({
    ...r,
    xp: statsMap.get(r.userId)?.xp ?? 0,
    level: statsMap.get(r.userId)?.level ?? 1,
  })).sort((a, b) => b.xp - a.xp || b.avgScore - a.avgScore);

  const start = (page - 1) * pageSize;
  const paged = enriched.slice(start, start + pageSize);

  return NextResponse.json({
    period,
    page,
    pageSize,
    total: enriched.length,
    entries: paged.map((r, i) => ({ rank: start + i + 1, ...r })),
  });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}