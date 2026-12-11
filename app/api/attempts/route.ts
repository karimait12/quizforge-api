import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser, supabaseAdmin } from '@/lib/supabase-admin';
import { gradeAttempt } from '@/lib/grading';

export async function GET(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const quizId = req.nextUrl.searchParams.get('quizId');

  let query = client
    .from('quiz_attempts')
    .select('*, quizzes(title, subject)')
    .eq('user_id', userData.user.id)
    .order('completed_at', { ascending: false });

  if (quizId) query = query.eq('quiz_id', quizId);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ attempts: data });
}

export async function POST(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const userClient = supabaseForUser(token);
  const { data: userData } = await userClient.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { quizId, answers, durationSeconds, questionIds } = body as {
    quizId: string;
    answers: Record<string, string>;
    durationSeconds?: number;
    /** Optional subset, used by "practice mistakes only". */
    questionIds?: string[];
  };

  if (!quizId || !answers || typeof answers !== 'object') {
    return NextResponse.json({ error: 'Missing quizId or answers' }, { status: 400 });
  }

  // Only the owner can record an attempt for a quiz.
  const { data: quiz } = await userClient
    .from('quizzes')
    .select('id, subject')
    .eq('id', quizId)
    .maybeSingle();
  if (!quiz) return NextResponse.json({ error: 'Quiz not found' }, { status: 404 });

  let questionsQuery = supabaseAdmin
    .from('questions')
    .select('id, question_type, question_text, correct_answer, position')
    .eq('quiz_id', quizId);

  if (Array.isArray(questionIds) && questionIds.length > 0) {
    questionsQuery = questionsQuery.in('id', questionIds);
  }

  const { data: questions, error: questionsError } = await questionsQuery.order(
    'position',
    { ascending: true }
  );
  if (questionsError) {
    return NextResponse.json({ error: questionsError.message }, { status: 400 });
  }
  if (!questions || questions.length === 0) {
    return NextResponse.json({ error: 'Quiz has no questions' }, { status: 404 });
  }

  const graded = await gradeAttempt(questions, answers);
  const gradedById = new Map(graded.map((entry) => [entry.questionId, entry]));
  const correct = graded.filter((entry) => entry.correct).length;
  const total = questions.length;
  const score = total > 0 ? Math.round((correct / total) * 100) : 0;

  const { data: attempt, error } = await userClient
    .from('quiz_attempts')
    .insert({
      user_id: userData.user.id,
      quiz_id: quizId,
      score,
      total_questions: total,
      correct_answers: correct,
      incorrect_answers: total - correct,
      duration_seconds: durationSeconds ?? 0,
    })
    .select()
    .single();

  if (error || !attempt) {
    return NextResponse.json({ error: error?.message ?? 'Could not save attempt' }, { status: 400 });
  }

  const answerRows = questions.map((question) => ({
    attempt_id: attempt.id,
    question_id: question.id,
    selected_answer: answers[question.id] ?? null,
    is_correct: gradedById.get(question.id)?.correct ?? false,
  }));
  await userClient.from('attempt_answers').insert(answerRows);

  return NextResponse.json({
    attemptId: attempt.id,
    score,
    correct,
    total,
    results: graded,
  });
}

// CORS preflight for browser clients (Expo web).
export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
