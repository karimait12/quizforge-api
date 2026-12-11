import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getUserByEmail } from '@/lib/users';

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  fullName: z.string().min(2).optional(),
});

const OTP_EXPIRY_MINUTES = 10;
const MAX_REQUESTS_PER_HOUR = 5;

function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function generateCode(): string {
  return String(crypto.randomInt(10000, 99999 + 1)).padStart(5, '0');
}

async function sendEmail(to: string, code: string): Promise<boolean> {
  const resendKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || 'QuizForge <no-reply@quizforge.app>';
  if (resendKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject: `${code} is your QuizForge verification code`,
          html: `<div style="font-family:sans-serif;padding:24px"><h2>Verify your email</h2><p>Your QuizForge verification code is:</p><p style="font-size:32px;font-weight:700;letter-spacing:6px">${code}</p><p>This code expires in ${OTP_EXPIRY_MINUTES} minutes.</p></div>`,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[DEV] OTP for ${to}: ${code}`);
  }
  return true;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
    }
    const { email, password, fullName } = parsed.data;
    const normalizedEmail = email.toLowerCase().trim();

    // Rate limit: count recent codes for this email
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: recentCount } = await supabaseAdmin
      .from('email_otp_codes')
      .select('*', { count: 'exact', head: true })
      .eq('email', normalizedEmail)
      .gte('created_at', oneHourAgo);

    if ((recentCount ?? 0) >= MAX_REQUESTS_PER_HOUR) {
      return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429 });
    }

    // Check existing user
    const existingUser = await getUserByEmail(normalizedEmail);
    let userId = existingUser?.id;

    if (!userId) {
      const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: normalizedEmail,
        password,
        email_confirm: false,
        user_metadata: { full_name: fullName ?? '' },
      });
      if (createError || !created?.user) {
        return NextResponse.json({ error: createError?.message || 'Failed to create account' }, { status: 400 });
      }
      userId = created.user.id;
    } else {
      // If already verified, tell client
      if (existingUser?.email_confirmed_at) {
        return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 });
      }
      // Do NOT overwrite the password of an unverified account: the caller
      // has not proven ownership of the email yet. The original password
      // stands and becomes usable once the OTP sent below is verified.
    }

    // Invalidate previous unused codes
    await supabaseAdmin
      .from('email_otp_codes')
      .update({ used: true })
      .eq('email', normalizedEmail)
      .eq('used', false);

    const code = generateCode();
    const codeHash = hashCode(code);
    const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000).toISOString();

    const { error: insertError } = await supabaseAdmin.from('email_otp_codes').insert({
      email: normalizedEmail,
      code_hash: codeHash,
      purpose: 'signup',
      expires_at: expiresAt,
    });

    if (insertError) {
      return NextResponse.json({ error: 'Failed to create verification code' }, { status: 500 });
    }

    const emailed = await sendEmail(normalizedEmail, code);

    const response: Record<string, unknown> = { success: true, email: normalizedEmail };
    if (!process.env.RESEND_API_KEY && process.env.NODE_ENV !== 'production') {
      response.devCode = code;
    }
    if (!emailed && process.env.RESEND_API_KEY) {
      return NextResponse.json({ error: 'Failed to send email' }, { status: 500 });
    }

    return NextResponse.json(response);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}