import { NextRequest, NextResponse } from 'next/server';
import { requestUser } from '@/lib/request-user';
import { supabaseAdmin } from '@/lib/supabase-admin';

const ROLES = ['student', 'parent', 'teacher', 'other'] as const;
const LANGUAGES = ['en', 'fr', 'ar'] as const;

function stringField(value: unknown, field: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (field === 'name' && (trimmed.length < 1 || trimmed.length > 60)) return undefined;
  if (field === 'avatarUrl') {
    if (trimmed.length > 2048) return undefined;
    if (!/^https?:\/\//i.test(trimmed)) return undefined;
  }
  return trimmed;
}

async function loadProfile(client: any, userId: string, email: string | undefined) {
  const { data } = await client
    .from('profiles')
    .select('id, full_name, email, avatar_url, preferred_language, role')
    .eq('id', userId)
    .maybeSingle();
  return {
    id: userId,
    name: data?.full_name || email?.split('@')[0] || 'User',
    email: data?.email || email || '',
    avatarUrl: data?.avatar_url ?? null,
    role: ROLES.includes(data?.role) ? data.role : 'student',
    preferredLanguage: LANGUAGES.includes(data?.preferred_language)
      ? data.preferred_language
      : 'en',
  };
}

export async function GET(req: NextRequest) {
  const auth = await requestUser(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const profile = await loadProfile(auth.client, auth.user.id, auth.user.email ?? undefined);
  return NextResponse.json({ profile });
}

export async function PATCH(req: NextRequest) {
  const auth = await requestUser(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  const nameValue = has('name') ? body.name : body.full_name;
  const name = stringField(nameValue, 'name');
  if (name === undefined && (has('name') || has('full_name'))) {
    return NextResponse.json({ error: 'Name must be between 1 and 60 characters.' }, { status: 400 });
  }
  if (name !== undefined) patch.full_name = name;

  const avatarValue = has('avatarUrl') ? body.avatarUrl : body.avatar_url;
  const avatarUrl = stringField(avatarValue, 'avatarUrl');
  if (avatarUrl === undefined && (has('avatarUrl') || has('avatar_url'))) {
    return NextResponse.json(
      { error: 'Avatar must be an http(s) URL.' },
      { status: 400 }
    );
  }
  if (avatarUrl !== undefined) patch.avatar_url = avatarUrl;

  if (body.role !== undefined) {
    if (typeof body.role !== 'string' || !ROLES.includes(body.role as any)) {
      return NextResponse.json({ error: 'Invalid role.' }, { status: 400 });
    }
    patch.role = body.role;
  }

  if (body.preferredLanguage !== undefined) {
    if (
      typeof body.preferredLanguage !== 'string' ||
      !LANGUAGES.includes(body.preferredLanguage as any)
    ) {
      return NextResponse.json({ error: 'Invalid preferred language.' }, { status: 400 });
    }
    patch.preferred_language = body.preferredLanguage;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const { error } = await auth.client
    .from('profiles')
    .update(patch)
    .eq('id', auth.user.id);

  if (error) {
    return NextResponse.json({ error: error.message || 'Could not save profile.' }, { status: 400 });
  }

  // Keep auth metadata in sync for clients that still read the display name
  // locally. This is best-effort — the profiles row is the source of truth.
  await supabaseAdmin.auth.admin
    .updateUserById(auth.user.id, {
      user_metadata: {
        ...(auth.user.user_metadata ?? {}),
        ...(name !== undefined ? { full_name: name, name } : {}),
        ...(avatarUrl !== undefined ? { avatar_url: avatarUrl } : {}),
        ...(patch.role ? { role: patch.role } : {}),
        ...(patch.preferred_language ? { preferred_language: patch.preferred_language } : {}),
      },
    })
    .catch(() => undefined);

  const profile = await loadProfile(auth.client, auth.user.id, auth.user.email ?? undefined);
  return NextResponse.json({ profile });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
