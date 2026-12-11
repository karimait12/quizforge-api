import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;

  const { data: attempt, error } = await client
    .from('quiz_attempts')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  if (!attempt) return NextResponse.json({ error: 'Attempt not found' }, { status: 404 });

  const { data: answers, error: answersError } = await client
    .from('attempt_answers')
    .select('question_id, selected_answer, is_correct')
    .eq('attempt_id', id);

  if (answersError) {
    return NextResponse.json({ error: answersError.message }, { status: 400 });
  }

  return NextResponse.json({ attempt, answers: answers ?? [] });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
