import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';
import { createPodcastSignedUrl } from '@/lib/study/tts';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const { data: material, error } = await client
    .from('study_set_materials')
    .select('audio_path, content')
    .eq('quiz_id', id)
    .eq('method', 'podcast')
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  if (!material) return NextResponse.json({ error: 'Podcast not found.' }, { status: 404 });

  if (!material.audio_path) {
    return NextResponse.json({ url: null, available: false });
  }

  const url = await createPodcastSignedUrl(material.audio_path);
  if (!url) {
    return NextResponse.json({ url: null, available: false });
  }
  return NextResponse.json({ url, available: true });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
