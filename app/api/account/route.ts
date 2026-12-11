import { NextRequest, NextResponse } from 'next/server';
import { requestUser } from '@/lib/request-user';
import { supabaseAdmin } from '@/lib/supabase-admin';

/** Permanently deletes the authenticated user and all cascading user data. */
export async function DELETE(req: NextRequest) {
  const auth = await requestUser(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let confirm = '';
  try {
    const body = (await req.json()) as Record<string, unknown>;
    confirm = typeof body.confirm === 'string' ? body.confirm.trim().toUpperCase() : '';
  } catch {
    // A missing body is treated as a missing confirmation below.
  }
  if (confirm !== 'DELETE') {
    return NextResponse.json(
      { error: 'Type DELETE to confirm account deletion.' },
      { status: 400 }
    );
  }

  const { error } = await supabaseAdmin.auth.admin.deleteUser(auth.user.id);
  if (error) {
    return NextResponse.json(
      { error: error.message || 'Could not delete the account.' },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
