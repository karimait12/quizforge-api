import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;

  const { data: quiz, error: quizError } = await client
    .from('quizzes')
    .select('*')
    .eq('id', id)
    .single();

  if (quizError || !quiz) {
    return NextResponse.json({ error: 'Study set not found.' }, { status: 404 });
  }

  const [{ data: questions }, { data: materials }, { data: source }] = await Promise.all([
    client.from('questions').select('*').eq('quiz_id', id).order('position', { ascending: true }),
    client
      .from('study_set_materials')
      .select('*')
      .eq('quiz_id', id)
      .order('created_at', { ascending: true }),
    quiz.source_id
      ? client
          .from('study_set_sources')
          .select('analysis')
          .eq('id', quiz.source_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const topics = new Set<string>();
  const addTopic = (value: unknown) => {
    if (typeof value !== 'string') return;
    const topic = value.trim();
    if (topic.length >= 2 && topic.length <= 100) topics.add(topic);
  };
  addTopic(quiz.subject);
  const analysis =
    source?.analysis && typeof source.analysis === 'object'
      ? (source.analysis as Record<string, unknown>)
      : {};
  if (Array.isArray(analysis.keyConcepts)) analysis.keyConcepts.forEach(addTopic);
  if (Array.isArray(analysis.chapters)) {
    analysis.chapters.forEach((chapter) => {
      if (chapter && typeof chapter === 'object' && 'title' in chapter) {
        addTopic(chapter.title);
      }
    });
  }
  if (Array.isArray(analysis.definitions)) {
    analysis.definitions.forEach((definition) => {
      if (definition && typeof definition === 'object' && 'term' in definition) {
        addTopic(definition.term);
      }
    });
  }
  for (const material of materials ?? []) {
    const content =
      material.content && typeof material.content === 'object'
        ? (material.content as Record<string, unknown>)
        : {};
    if (Array.isArray(content.sections)) {
      content.sections.forEach((section) => {
        if (section && typeof section === 'object' && 'heading' in section) {
          addTopic(section.heading);
        }
      });
    }
    if (Array.isArray(content.cards)) {
      content.cards.forEach((card) => {
        if (card && typeof card === 'object' && 'tags' in card && Array.isArray(card.tags)) {
          card.tags.forEach(addTopic);
        }
      });
    }
  }

  return NextResponse.json({
    quiz,
    questions: questions ?? [],
    materials: materials ?? [],
    topics: [...topics],
  });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
