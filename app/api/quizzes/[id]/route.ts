import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const client = supabaseForUser(token);
  const { data: quiz, error } = await client.from('quizzes').select('*').eq('id', id).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 404 });

  const { data: questions } = await client
    .from('questions')
    .select('*')
    .eq('quiz_id', id)
    .order('position', { ascending: true });

  // Multi-material study sets expose their generated notes / flashcards / etc.
  // Older quiz-only sets simply return an empty array.
  const { data: materials } = await client
    .from('study_set_materials')
    .select('*')
    .eq('quiz_id', id)
    .order('created_at', { ascending: true });

  return NextResponse.json({ quiz, questions, materials: materials ?? [] });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const client = supabaseForUser(token);
  const { error } = await client.from('quizzes').delete().eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const client = supabaseForUser(token);
  const { data: userData, error: authError } = await client.auth.getUser();
  if (authError || !userData.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await req.json()) as { questions?: unknown; title?: unknown; folderId?: unknown };

  // Rename / move study set (no questions payload)
  if (!Array.isArray(body.questions)) {
    const updates: Record<string, unknown> = {};

    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || !body.title.trim()) {
        return NextResponse.json({ error: 'Study set name cannot be empty.' }, { status: 400 });
      }
      const title = body.title.trim();
      if (title.length > 120) {
        return NextResponse.json({ error: 'Study set name is too long.' }, { status: 400 });
      }
      updates.title = title;
    }

    if (body.folderId !== undefined) {
      if (body.folderId === null || body.folderId === '') {
        updates.folder_id = null;
      } else if (typeof body.folderId === 'string') {
        const { data: folder, error: folderError } = await client
          .from('study_folders')
          .select('id')
          .eq('id', body.folderId)
          .maybeSingle();
        if (folderError || !folder) {
          return NextResponse.json({ error: 'Folder not found.' }, { status: 404 });
        }
        updates.folder_id = body.folderId;
      } else {
        return NextResponse.json({ error: 'Invalid folder.' }, { status: 400 });
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No changes provided.' }, { status: 400 });
    }

    const { data: quiz, error } = await client
      .from('quizzes')
      .update(updates)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    if (!quiz) return NextResponse.json({ error: 'Study set not found.' }, { status: 404 });
    return NextResponse.json({ ok: true, quiz });
  }

  if (body.questions.length === 0 || body.questions.length > 500) {
    return NextResponse.json({ error: 'Provide the questions to update.' }, { status: 400 });
  }

  const { data: quiz, error: quizError } = await client
    .from('quizzes')
    .select('id')
    .eq('id', id)
    .maybeSingle();
  if (quizError || !quiz) {
    return NextResponse.json({ error: 'Study set not found.' }, { status: 404 });
  }

  const { data: existingQuestions, error: questionsError } = await client
    .from('questions')
    .select('id, position')
    .eq('quiz_id', id)
    .order('position', { ascending: true });
  if (questionsError) {
    return NextResponse.json({ error: 'Could not load the existing questions.' }, { status: 500 });
  }
  if (!existingQuestions?.length || existingQuestions.length !== body.questions.length) {
    return NextResponse.json(
      { error: 'The question list changed. Reload the study set and try again.' },
      { status: 409 }
    );
  }

  const updates: {
    id: string;
    question_text: string;
    question_type: string;
    options: string[];
    correct_answer: string;
    explanation: string;
    difficulty: string;
  }[] = [];
  for (let index = 0; index < body.questions.length; index += 1) {
    const raw = body.questions[index];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return NextResponse.json({ error: `Question ${index + 1} is invalid.` }, { status: 400 });
    }
    const item = raw as Record<string, unknown>;
    const questionText = typeof item.question_text === 'string' ? item.question_text.trim() : '';
    const correctAnswer = typeof item.correct_answer === 'string' ? item.correct_answer.trim() : '';
    const explanation = typeof item.explanation === 'string' ? item.explanation.trim() : '';
    const questionType = item.question_type;
    const options = Array.isArray(item.options)
      ? item.options.filter((option): option is string => typeof option === 'string').map((option) => option.trim())
      : [];
    const difficulty = item.difficulty;
    if (
      !questionText ||
      questionText.length > 2000 ||
      !correctAnswer ||
      correctAnswer.length > 1000 ||
      explanation.length > 4000 ||
      !['multiple_choice', 'true_false', 'short_answer'].includes(String(questionType)) ||
      !['easy', 'medium', 'hard'].includes(String(difficulty)) ||
      options.length > 6 ||
      (questionType === 'multiple_choice' && (options.length < 2 || !options.includes(correctAnswer))) ||
      (questionType === 'true_false' &&
        (options.length !== 2 ||
          options[0].toLowerCase() !== 'true' ||
          options[1].toLowerCase() !== 'false' ||
          !['true', 'false'].includes(correctAnswer.toLowerCase()))) ||
      (questionType === 'short_answer' && options.length !== 0)
    ) {
      return NextResponse.json(
        { error: `Question ${index + 1} has invalid text, answer, options, or difficulty.` },
        { status: 400 }
      );
    }
    updates.push({
      id: existingQuestions[index].id,
      question_text: questionText,
      question_type: String(questionType),
      options,
      correct_answer: correctAnswer,
      explanation,
      difficulty: String(difficulty),
    });
  }

  for (const question of updates) {
    const { error } = await client
      .from('questions')
      .update({
        question_text: question.question_text,
        question_type: question.question_type,
        options: question.options,
        correct_answer: question.correct_answer,
        explanation: question.explanation,
        difficulty: question.difficulty,
      })
      .eq('id', question.id)
      .eq('quiz_id', id);
    if (error) {
      return NextResponse.json({ error: `Could not update a question: ${error.message}` }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true, updated: updates.length });
}

// CORS preflight for browser clients (Expo web).
export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
