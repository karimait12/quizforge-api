import { NextRequest, NextResponse } from 'next/server';
import { requestUser } from '@/lib/request-user';
import { supabaseAdmin } from '@/lib/supabase-admin';

/**
 * Returns everything the signed-in user owns as one JSON document. All reads
 * go through the user's RLS-scoped client; the only admin read is the AI log,
 * which has no client-facing SELECT policy.
 */
export async function GET(req: NextRequest) {
  const auth = await requestUser(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { client, user } = auth;
  const [
    profile,
    subscription,
    usage,
    quizzes,
    questions,
    attempts,
    attemptAnswers,
    studySources,
    studyMaterials,
  ] = await Promise.all([
    client.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    client.from('subscriptions').select('*').eq('user_id', user.id).maybeSingle(),
    client.from('usage_credits').select('*').eq('user_id', user.id),
    client.from('quizzes').select('*').eq('user_id', user.id),
    client.from('questions').select('*'),
    client.from('quiz_attempts').select('*').eq('user_id', user.id),
    client.from('attempt_answers').select('*'),
    client.from('study_set_sources').select('*').eq('user_id', user.id),
    client.from('study_set_materials').select('*').eq('user_id', user.id),
  ]);

  const { data: aiUsage } = await supabaseAdmin
    .from('ai_usage_logs')
    .select('*')
    .eq('user_id', user.id);

  const failed = [
    profile,
    subscription,
    usage,
    quizzes,
    questions,
    attempts,
    attemptAnswers,
    studySources,
    studyMaterials,
  ].find((result) => result.error);
  if (failed?.error) {
    return NextResponse.json(
      { error: failed.error.message || 'Could not export your data.' },
      { status: 500 }
    );
  }

  return NextResponse.json({
    format: 'quizforge-account-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    userId: user.id,
    profile: profile.data ?? null,
    subscription: subscription.data ?? null,
    usageCredits: usage.data ?? [],
    quizzes: quizzes.data ?? [],
    questions: questions.data ?? [],
    attempts: attempts.data ?? [],
    attemptAnswers: attemptAnswers.data ?? [],
    studySetSources: studySources.data ?? [],
    studySetMaterials: studyMaterials.data ?? [],
    aiUsageLogs: aiUsage ?? [],
  });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
