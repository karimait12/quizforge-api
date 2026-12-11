import Link from 'next/link';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';

export const dynamic = 'force-dynamic';

type SearchParams = { q?: string; subject?: string; status?: string; page?: string };

export default async function QuizzesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const q = params.q?.trim() ?? '';
  const subject = params.subject?.trim() ?? '';
  const status = params.status?.trim() ?? '';
  const page = Math.max(1, Number(params.page ?? '1'));
  const pageSize = 25;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabaseAdmin
    .from('quizzes')
    .select('id, title, subject, difficulty, status, question_count, source_type, source_language, featured, hidden, moderation_status, created_at, user_id, profiles(email, full_name)', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to);

  if (q) query = query.ilike('title', `%${q}%`);
  if (subject) query = query.eq('subject', subject);
  if (status && status !== 'all') query = query.eq('status', status);

  const { data: quizzes, count, error } = await query;
  const subjects = Array.from(new Set((quizzes ?? []).map((quiz: any) => quiz.subject).filter(Boolean)));

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / pageSize));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Quizzes & content</h1>
          <p className="mt-1 text-sm text-muted-foreground">Review, feature, hide, or remove generated quizzes.</p>
        </div>
        <form className="flex flex-col gap-2 sm:flex-row" method="get">
          <input name="q" defaultValue={q} placeholder="Search title" className="input sm:w-64" />
          <input name="subject" defaultValue={subject} placeholder="Subject" className="input sm:w-44" />
          <select name="status" defaultValue={status || 'all'} className="input sm:w-40">
            <option value="all">All statuses</option>
            <option value="ready">Ready</option>
            <option value="draft">Draft</option>
            <option value="failed">Failed</option>
          </select>
          <button type="submit" className="btn btn-primary">Filter</button>
        </form>
      </div>

      <div className="card table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Owner</th>
              <th>Subject</th>
              <th>Difficulty</th>
              <th>Status</th>
              <th>Questions</th>
              <th>Flags</th>
              <th>Created</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(quizzes ?? []).map((quiz: any) => (
              <tr key={quiz.id}>
                <td>
                  <p className="font-medium">{quiz.title}</p>
                  <p className="text-xs text-muted-foreground">{quiz.id}</p>
                </td>
                <td>{quiz.profiles?.full_name || quiz.profiles?.email || quiz.user_id}</td>
                <td>{quiz.subject || '—'}</td>
                <td>{quiz.difficulty}</td>
                <td>{quiz.status}</td>
                <td>{quiz.question_count}</td>
                <td>
                  {quiz.featured ? <span className="badge badge-success">featured</span> : null}
                  {quiz.hidden ? <span className="badge badge-warning">hidden</span> : null}
                </td>
                <td>{formatDate(quiz.created_at)}</td>
                <td>
                  <Link href={`/admin/quizzes/${quiz.id}`} className="btn">Review</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {error ? <p className="p-4 text-sm text-destructive">{error.message}</p> : null}
      </div>

      <div className="flex items-center justify-between text-sm">
        <p className="text-muted-foreground">{number(count)} quizzes · page {page} of {totalPages}</p>
        <div className="flex gap-2">
          {page > 1 ? <Link href={`/admin/quizzes?page=${page - 1}&q=${encodeURIComponent(q)}&subject=${encodeURIComponent(subject)}&status=${status || 'all'}`} className="btn">Previous</Link> : null}
          {page < totalPages ? <Link href={`/admin/quizzes?page=${page + 1}&q=${encodeURIComponent(q)}&subject=${encodeURIComponent(subject)}&status=${status || 'all'}`} className="btn">Next</Link> : null}
        </div>
      </div>
    </div>
  );
}