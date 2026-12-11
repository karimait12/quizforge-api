import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser, supabaseAdmin } from '@/lib/supabase-admin';
import crypto from 'crypto';

export async function POST(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userClient = supabaseForUser(token);
  const { data: userData } = await userClient.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { quizId, isPublic = false, allowDuplicate = true } = body as { quizId: string; isPublic?: boolean; allowDuplicate?: boolean };

  // verify ownership
  const { data: quiz } = await supabaseAdmin.from('quizzes').select('id, user_id').eq('id', quizId).single();
  if (!quiz || quiz.user_id !== userData.user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  // reuse existing token if present
  const { data: existing } = await supabaseAdmin.from('shared_quizzes').select('*').eq('quiz_id', quizId).maybeSingle();
  if (existing) {
    await supabaseAdmin.from('shared_quizzes').update({ is_public: isPublic, allow_duplicate: allowDuplicate }).eq('id', existing.id);
    return NextResponse.json({ shareToken: existing.share_token, isPublic, allowDuplicate });
  }

  const shareToken = crypto.randomBytes(16).toString('hex');
  const { error } = await supabaseAdmin.from('shared_quizzes').insert({
    quiz_id: quizId,
    owner_id: userData.user.id,
    share_token: shareToken,
    is_public: isPublic,
    allow_duplicate: allowDuplicate,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ shareToken, isPublic, allowDuplicate });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}