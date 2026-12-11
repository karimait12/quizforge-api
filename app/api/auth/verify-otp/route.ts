import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getUserByEmail } from '@/lib/users';
import { claimOtpAttempt } from '@/lib/auth/otp-claim';
import { createInAppNotifications } from '@/lib/in-app-notifications';
import { WELCOME_BODY, WELCOME_TITLE } from '@/lib/automations';

const schema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{5}$/),
});

function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid code format' }, { status: 400 });
    }
    const { email, code } = parsed.data;
    const normalizedEmail = email.toLowerCase().trim();

    // Get latest unused code
    const { data: rows, error: fetchError } = await supabaseAdmin
      .from('email_otp_codes')
      .select('*')
      .eq('email', normalizedEmail)
      .eq('used', false)
      .order('created_at', { ascending: false })
      .limit(1);

    if (fetchError || !rows || rows.length === 0) {
      return NextResponse.json({ error: 'No verification code found. Request a new one.' }, { status: 400 });
    }

    const record = rows[0];

    if (new Date(record.expires_at) < new Date()) {
      await supabaseAdmin.from('email_otp_codes').update({ used: true }).eq('id', record.id);
      return NextResponse.json({ error: 'Code expired. Request a new one.' }, { status: 400 });
    }

    // Atomically claim one attempt (increment + budget check in a single
    // conditional UPDATE, migration 0015) so parallel requests cannot
    // exceed max_attempts by racing a stale read.
    const claimed = await claimOtpAttempt(supabaseAdmin, record.id);
    if (!claimed) {
      return NextResponse.json({ error: 'Too many attempts. Request a new code.' }, { status: 400 });
    }

    const inputHash = Buffer.from(hashCode(code), 'hex');
    const storedHash = Buffer.from(String(record.code_hash), 'hex');
    if (inputHash.length !== storedHash.length || !crypto.timingSafeEqual(inputHash, storedHash)) {
      return NextResponse.json({ error: 'Invalid code. Please try again.' }, { status: 400 });
    }

    // Mark code used
    await supabaseAdmin.from('email_otp_codes').update({ used: true }).eq('id', record.id);

    // Mark user email confirmed
    const userData = await getUserByEmail(normalizedEmail);
    if (userData?.id) {
      await supabaseAdmin.auth.admin.updateUserById(userData.id, { email_confirm: true });
      // In-app welcome only here: no push token can exist yet (the app
      // registers it after sign-in). The welcome PUSH is sent exactly once
      // from POST /api/push-tokens on first token registration.
      try {
        await createInAppNotifications({
          userIds: [userData.id],
          title: WELCOME_TITLE,
          body: WELCOME_BODY,
          category: 'system',
          priority: 'normal',
          language: 'en',
        });
      } catch (e) {
        console.warn('[auth] welcome in-app notification failed', {
          userId: userData.id,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    }

    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}