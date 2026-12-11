import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';

function isAdmin(req: NextRequest): boolean {
  const token = req.headers.get('x-admin-token');
  return !!token && token === process.env.ADMIN_TOKEN;
}

export async function GET(req: NextRequest) {
  if (!isAdmin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [users, quizzes, attempts, usage] = await Promise.all([
    supabaseAdmin.from('profiles').select('id, email, full_name, created_at', { count: 'exact', head: false }),
    supabaseAdmin.from('quizzes').select('id, status, created_at', { count: 'exact', head: false }),
    supabaseAdmin.from('quiz_attempts').select('id, score, completed_at', { count: 'exact', head: false }),
    supabaseAdmin.from('usage_credits').select('*'),
  ]);

  const totalUsers = users.count ?? 0;
  const totalQuizzes = quizzes.count ?? 0;
  const totalAttempts = attempts.count ?? 0;
  const avgScore =
    attempts.data && attempts.data.length
      ? Math.round(attempts.data.reduce((s: number, a: any) => s + (a.score ?? 0), 0) / attempts.data.length)
      : 0;

  return NextResponse.json({
    totalUsers,
    totalQuizzes,
    totalAttempts,
    avgScore,
    recentUsers: (users.data ?? []).slice(0, 10),
    recentQuizzes: (quizzes.data ?? []).slice(0, 10),
    usage: usage.data ?? [],
  });
}
