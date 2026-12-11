import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';
import { parseFolderDeleteMode } from '@/lib/folders/mode';

type Params = { params: Promise<{ id: string }> };

async function authenticate(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return null;
  const client = supabaseForUser(token);
  const { data: userData } = await client.auth.getUser(token);
  if (!userData.user) return null;
  return { client, user: userData.user };
}

function duplicateMessage(message: string): string {
  return /duplicate|unique/i.test(message)
    ? 'A folder with this name already exists.'
    : message;
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await authenticate(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return NextResponse.json({ error: 'Folder name cannot be empty.' }, { status: 400 });
  if (name.length > 80) return NextResponse.json({ error: 'Folder name is too long.' }, { status: 400 });

  const { data, error } = await auth.client
    .from('study_folders')
    .update({ name })
    .eq('id', id)
    .select('id, name, created_at')
    .maybeSingle();
  if (error) return NextResponse.json({ error: duplicateMessage(error.message) }, { status: 400 });
  if (!data) return NextResponse.json({ error: 'Folder not found.' }, { status: 404 });

  return NextResponse.json({ folder: data });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await authenticate(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const mode = parseFolderDeleteMode(req.nextUrl.searchParams.get('mode'));

  const { data: folder, error: folderError } = await auth.client
    .from('study_folders')
    .select('id')
    .eq('id', id)
    .maybeSingle();
  if (folderError) return NextResponse.json({ error: folderError.message }, { status: 500 });
  if (!folder) return NextResponse.json({ error: 'Folder not found.' }, { status: 404 });

  // Safe-by-default: 'unfile' nulls folder_id on the folder's study sets
  // (the FK is ON DELETE SET NULL, but we do it explicitly and count them);
  // 'delete_sets' is the only mode that removes the sets themselves.
  let affectedSets = 0;
  if (mode === 'unfile') {
    const { data: updated, error } = await auth.client
      .from('quizzes')
      .update({ folder_id: null })
      .eq('folder_id', id)
      .select('id');
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    affectedSets = updated?.length ?? 0;
  } else {
    const { data: deleted, error } = await auth.client
      .from('quizzes')
      .delete()
      .eq('folder_id', id)
      .select('id');
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    affectedSets = deleted?.length ?? 0;
  }

  const { error: deleteError } = await auth.client
    .from('study_folders')
    .delete()
    .eq('id', id);
  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 400 });

  return NextResponse.json({ ok: true, mode, affectedSets });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
