import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { data: shared } = await supabaseAdmin
    .from('shared_quizzes')
    .select('*, quizzes(*)')
    .eq('share_token', token)
    .maybeSingle();
  if (!shared) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!shared.is_public) {
    // Private: require a valid signed-in user, not just any header.
    const auth = req.headers.get('authorization')?.replace('Bearer ', '');
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { data: authData } = await supabaseAdmin.auth.getUser(auth);
    if (!authData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const quizId = shared.quiz_id;
  const { data: questions } = await supabaseAdmin.from('questions').select('*').eq('quiz_id', quizId).order('position');
  return NextResponse.json({
    quiz: shared.quizzes,
    questions: questions ?? [],
    allowDuplicate: shared.allow_duplicate,
  });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}