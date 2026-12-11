import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin, supabaseForUser } from '@/lib/supabase-admin';
import { isStudyMethod } from '@/lib/study/materials';

export const maxDuration = 60;

export const dynamic = 'force-dynamic';

function normalizeLanguage(value: unknown): string {
  const code = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[a-z]{2,8}$/.test(code) ? code : 'en';
}

function deriveDifficulty(configs: Record<string, unknown>): 'easy' | 'medium' | 'hard' {
  for (const method of ['quiz', 'flashcards', 'written_questions', 'fill_in_the_blanks', 'tutor']) {
    const config = configs[method];
    if (config && typeof config === 'object') {
      const difficulty = String((config as Record<string, unknown>).difficulty ?? '').toLowerCase();
      if (difficulty === 'easy' || difficulty === 'medium' || difficulty === 'hard') {
        return difficulty;
      }
    }
  }
  return 'medium';
}

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get('authorization')?.replace('Bearer ', '');
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const userClient = supabaseForUser(token);
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = userData.user.id;

    const body = (await req.json()) as {
      sourceId?: string;
      methods?: unknown;
      language?: string;
      title?: string;
      subject?: string;
      configs?: Record<string, unknown>;
      requestId?: string;
    };

    if (!body.sourceId) {
      return NextResponse.json({ error: 'Missing processed source.' }, { status: 400 });
    }

    const methods = Array.isArray(body.methods)
      ? [...new Set(body.methods.filter(isStudyMethod))]
      : [];
    if (!methods.length) {
      return NextResponse.json(
        { error: 'Select at least one study method to generate.' },
        { status: 400 }
      );
    }

    const { data: source, error: sourceError } = await supabaseAdmin
      .from('study_set_sources')
      .select('id, user_id, title, detected_language')
      .eq('id', body.sourceId)
      .single();

    if (sourceError || !source || source.user_id !== userId) {
      return NextResponse.json({ error: 'This source was not found.' }, { status: 404 });
    }

    // Idempotency: reuse a very recent draft created from the same source so a
    // double-tap or a retried request never charges twice or creates duplicates.
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: recent } = await supabaseAdmin
      .from('quizzes')
      .select('id, title, status, created_at, material_kinds')
      .eq('user_id', userId)
      .eq('source_id', body.sourceId)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (recent) {
      return NextResponse.json({
        quizId: recent.id,
        title: recent.title,
        reused: true,
      });
    }

    const language = normalizeLanguage(body.language ?? source.detected_language);
    const configs =
      body.configs && typeof body.configs === 'object' && !Array.isArray(body.configs)
        ? body.configs
        : {};
    const difficulty = deriveDifficulty(configs);
    const title = (body.title?.trim() || source.title || 'Untitled Study Set').slice(0, 160);
    const subject =
      typeof body.subject === 'string' && body.subject.trim()
        ? body.subject.trim().slice(0, 120)
        : null;

    const { data: quiz, error: quizError } = await supabaseAdmin
      .from('quizzes')
      .insert({
        user_id: userId,
        title,
        subject,
        source_type: 'text',
        source_language: language,
        study_language: language,
        difficulty,
        question_count: 1,
        status: 'draft',
        source_id: source.id,
        material_kinds: methods,
      })
      .select('id, title, status, created_at')
      .single();

    if (quizError || !quiz) {
      return NextResponse.json(
        { error: quizError?.message ?? 'Could not create the study set.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      quizId: quiz.id,
      title: quiz.title,
      language,
      difficulty,
      methods,
      reused: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create the study set.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
