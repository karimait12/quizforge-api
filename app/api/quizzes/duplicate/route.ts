import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser, supabaseAdmin } from '@/lib/supabase-admin';

type QuizRow = Record<string, any>;

export async function POST(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userClient = supabaseForUser(token);
  const { data: userData } = await userClient.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { shareToken?: string; quizId?: string };
  const shareToken = typeof body.shareToken === 'string' ? body.shareToken.trim() : '';
  const quizId = typeof body.quizId === 'string' ? body.quizId.trim() : '';

  let srcQuiz: QuizRow | null = null;

  if (quizId) {
    // Duplicate own study set
    const { data, error } = await userClient.from('quizzes').select('*').eq('id', quizId).maybeSingle();
    if (error || !data) return NextResponse.json({ error: 'Study set not found.' }, { status: 404 });
    srcQuiz = data as QuizRow;
  } else if (shareToken) {
    const { data: shared } = await supabaseAdmin
      .from('shared_quizzes')
      .select('*')
      .eq('share_token', shareToken)
      .maybeSingle();
    if (!shared || !shared.allow_duplicate) return NextResponse.json({ error: 'Cannot duplicate' }, { status: 403 });

    const { data } = await supabaseAdmin.from('quizzes').select('*').eq('id', shared.quiz_id).single();
    if (!data) return NextResponse.json({ error: 'Quiz not found' }, { status: 404 });
    srcQuiz = data as QuizRow;
  } else {
    return NextResponse.json({ error: 'Provide quizId or shareToken.' }, { status: 400 });
  }

  const baseTitle = String(srcQuiz.title || 'Untitled study set').trim() || 'Untitled study set';
  const copyTitle = quizId ? `${baseTitle} (Copy)`.slice(0, 120) : baseTitle;

  const insertQuiz: Record<string, unknown> = {
    user_id: userData.user.id,
    title: copyTitle,
    subject: srcQuiz.subject ?? null,
    source_type: srcQuiz.source_type ?? 'text',
    source_language: srcQuiz.source_language ?? 'en',
    difficulty: srcQuiz.difficulty ?? 'medium',
    question_count: srcQuiz.question_count ?? 0,
    status: srcQuiz.status ?? 'ready',
  };
  // Preserve optional columns when present.
  if ('source_file_path' in srcQuiz) insertQuiz.source_file_path = srcQuiz.source_file_path ?? null;
  if ('source_kind' in srcQuiz) insertQuiz.source_kind = srcQuiz.source_kind ?? null;
  if ('source_title' in srcQuiz) insertQuiz.source_title = srcQuiz.source_title ?? null;
  if ('source_url' in srcQuiz) insertQuiz.source_url = srcQuiz.source_url ?? null;
  if ('material_kinds' in srcQuiz) insertQuiz.material_kinds = srcQuiz.material_kinds ?? null;
  if ('folder_id' in srcQuiz) insertQuiz.folder_id = srcQuiz.folder_id ?? null;

  const { data: newQuiz, error } = await userClient.from('quizzes').insert(insertQuiz).select().single();
  if (error || !newQuiz) return NextResponse.json({ error: error?.message ?? 'Could not duplicate study set.' }, { status: 400 });

  const { data: qs } = await supabaseAdmin
    .from('questions')
    .select('*')
    .eq('quiz_id', srcQuiz.id)
    .order('position', { ascending: true });
  if (qs?.length) {
    const rows = qs.map((q: any) => ({
      quiz_id: newQuiz.id,
      question_text: q.question_text,
      question_type: q.question_type,
      options: q.options,
      correct_answer: q.correct_answer,
      explanation: q.explanation,
      difficulty: q.difficulty,
      source_reference: q.source_reference,
      position: q.position,
    }));
    const { error: qErr } = await userClient.from('questions').insert(rows);
    if (qErr) return NextResponse.json({ error: qErr.message }, { status: 400 });
  }

  // Copy study_set_materials when present (flashcards/notes/etc. stored as materials).
  const { data: materials } = await supabaseAdmin
    .from('study_set_materials')
    .select('*')
    .eq('quiz_id', srcQuiz.id)
    .order('created_at', { ascending: true });
  if (materials?.length) {
    const materialRows = materials.map((m: any) => {
      const row: Record<string, unknown> = {
        quiz_id: newQuiz.id,
        user_id: userData.user.id,
        type: m.type,
        title: m.title,
        content: m.content,
        status: m.status ?? 'ready',
      };
      if ('source_id' in m) row.source_id = m.source_id ?? null;
      if ('order_index' in m) row.order_index = m.order_index ?? null;
      if ('metadata' in m) row.metadata = m.metadata ?? null;
      if ('created_at' in m) {
        // let DB default set created_at for the copy
      }
      return row;
    });
    // Best effort: ignore if table/columns differ across environments.
    await userClient.from('study_set_materials').insert(materialRows);
  }

  return NextResponse.json({ ok: true, quizId: newQuiz.id, quiz: newQuiz });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
