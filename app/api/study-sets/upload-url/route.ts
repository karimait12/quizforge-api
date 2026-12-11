import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getExtension } from '@/lib/study/extract';

export const maxDuration = 30;

const ALLOWED_EXTENSIONS = new Set(['pdf', 'docx', 'pptx', 'txt', 'png', 'jpg', 'jpeg', 'webp']);
const MAX_BYTES = 10 * 1024 * 1024;

function safeFileName(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[^\w.-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 120) || 'file'
  );
}

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get('authorization')?.replace('Bearer ', '');
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = userData.user.id;

    const body = (await req.json()) as { fileName?: string; size?: number; mimeType?: string };
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
    if (!fileName) {
      return NextResponse.json({ error: 'Missing file name.' }, { status: 400 });
    }
    if (!ALLOWED_EXTENSIONS.has(getExtension(fileName))) {
      return NextResponse.json({ error: 'Unsupported file type.' }, { status: 415 });
    }
    if (
      typeof body.size !== 'number' ||
      !Number.isFinite(body.size) ||
      body.size <= 0 ||
      body.size > MAX_BYTES
    ) {
      return NextResponse.json({ error: 'File size must be between 1 byte and 10 MB.' }, { status: 413 });
    }

    const path = `${userId}/${crypto.randomUUID()}-${safeFileName(fileName)}`;
    const { data, error } = await supabaseAdmin.storage
      .from('lessons')
      .createSignedUploadUrl(path);

    if (error || !data?.signedUrl) {
      return NextResponse.json(
        { error: error?.message ?? 'Could not prepare the upload.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      path: data.path ?? path,
      token: data.token,
      signedUrl: data.signedUrl,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not prepare the upload.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
