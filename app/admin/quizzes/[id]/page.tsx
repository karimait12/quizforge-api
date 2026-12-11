import Link from 'next/link';
import { notFound } from 'next/navigation';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate } from '@/lib/utils';
import { deleteQuiz, toggleFeatured, toggleHidden } from '../actions';
import { ConfirmForm } from '@/components/admin/confirm-form';

export const dynamic = 'force-dynamic';

export default async function QuizDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ data: quiz }, { data: questions }] = await Promise.all([
    supabaseAdmin.from('quizzes').select('*, profiles(email, full_name)').eq('id', id).maybeSingle(),
    supabaseAdmin.from('questions').select('*').eq('quiz_id', id).order('position', { ascending: true }),
  ]);

  if (!quiz) notFound();

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/quizzes" className="text-sm text-muted-foreground hover:text-foreground">← Back to quizzes</Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{quiz.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {quiz.subject || 'No subject'} · {quiz.difficulty} · {quiz.source_language} · {quiz.question_count} questions
        </p>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Status" value={quiz.status} />
        <Stat label="Featured" value={quiz.featured ? 'Yes' : 'No'} />
        <Stat label="Hidden" value={quiz.hidden ? 'Yes' : 'No'} />
        <Stat label="Moderation" value={quiz.moderation_status} />
        <Stat label="Owner" value={quiz.profiles?.full_name || quiz.profiles?.email || quiz.user_id} />
        <Stat label="Source" value={quiz.source_type} />
        <Stat label="Created" value={formatDate(quiz.created_at)} />
        <Stat label="Quiz ID" value={quiz.id} />
      </section>

      <div className="flex flex-wrap gap-2">
        <form action={async () => { 'use server'; await toggleFeatured(quiz.id, !quiz.featured); }}>
          <button className="btn btn-primary" type="submit">{quiz.featured ? 'Unfeature' : 'Feature'}</button>
        </form>
        <form action={async () => { 'use server'; await toggleHidden(quiz.id, !quiz.hidden); }}>
          <button className="btn" type="submit">{quiz.hidden ? 'Unhide' : 'Hide'}</button>
        </form>
        <ConfirmForm action={async () => { 'use server'; await deleteQuiz(quiz.id); }} message="Delete this quiz and all of its questions?">
          <button className="btn btn-danger" type="submit">Delete quiz</button>
        </ConfirmForm>
      </div>

      <section className="space-y-4">
        <h2 className="text-base font-semibold">Questions and answers</h2>
        {(questions ?? []).map((question: any, index: number) => (
          <div key={question.id} className="card p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-muted-foreground">Question {index + 1} · {question.question_type} · {question.difficulty}</p>
                <p className="mt-2 font-medium">{question.question_text}</p>
              </div>
            </div>
            <div className="mt-4 space-y-2">
              {Array.isArray(question.options) ? question.options.map((option: string, optionIndex: number) => (
                <div
                  key={optionIndex}
                  className={`rounded-lg border px-3 py-2 text-sm ${
                    option === question.correct_answer ? 'border-primary bg-primary/10 font-medium' : 'border-border'
                  }`}
                >
                  {option}
                </div>
              )) : null}
            </div>
            <div className="mt-4 rounded-lg bg-muted p-3 text-sm">
              <p className="font-medium">Correct answer</p>
              <p>{question.correct_answer}</p>
              <p className="mt-2 font-medium">Explanation</p>
              <p>{question.explanation}</p>
              {question.source_reference ? <p className="mt-2 text-xs text-muted-foreground">Source: {question.source_reference}</p> : null}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 text-lg font-semibold">{String(value ?? '—')}</p>
    </div>
  );
}