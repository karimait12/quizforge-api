import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';

export async function GET(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await client
    .from('study_folders')
    .select('id, name, created_at')
    .order('name', { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const folders = data ?? [];
  const counts = new Map<string, number>();
  if (folders.length > 0) {
    const { data: filed } = await client
      .from('quizzes')
      .select('folder_id')
      .in('folder_id', folders.map((f) => f.id));
    for (const row of filed ?? []) {
      if (row.folder_id) counts.set(row.folder_id, (counts.get(row.folder_id) ?? 0) + 1);
    }
  }

  return NextResponse.json({
    folders: folders.map((folder) => ({ ...folder, setCount: counts.get(folder.id) ?? 0 })),
  });
}

export async function POST(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return NextResponse.json({ error: 'Folder name cannot be empty.' }, { status: 400 });
  if (name.length > 80) return NextResponse.json({ error: 'Folder name is too long.' }, { status: 400 });

  const { data, error } = await client
    .from('study_folders')
    .insert({ user_id: userData.user.id, name })
    .select('id, name, created_at')
    .single();
  if (error) {
    const msg = /duplicate|unique/i.test(error.message) ? 'A folder with this name already exists.' : error.message;
    return NextResponse.json({ error: msg }, { status: 400 });
  }
  return NextResponse.json({ folder: data });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
