import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';
import { supabaseForUser } from '@/lib/supabase-admin';
import {
  finalizeGenerationCredit,
  maybeNotifyCreditsLow,
  refundGenerationCredit,
  reserveGenerationCredit,
  UsageLimitError,
} from '@/lib/study/usage';
import { exceedsAudioSizeCap, transcribeRequestSchema } from '@/lib/transcribe/schema';
import { z } from 'zod';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const userClient = supabaseForUser(token);
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = userData.user.id;

    const parsed = transcribeRequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid transcription request.' }, { status: 400 });
    }
    const { audioBase64, mimeType, fileName, language } = parsed.data;

    const buffer = Buffer.from(audioBase64, 'base64');
    if (exceedsAudioSizeCap(buffer)) {
      return NextResponse.json({ error: 'Audio file is empty or too large.' }, { status: 413 });
    }

    // Charge one generation credit BEFORE the paid Whisper call.
    let creditChargeId = '';
    try {
      creditChargeId = await reserveGenerationCredit(userId);
    } catch (error) {
      if (error instanceof UsageLimitError) {
        return NextResponse.json({ error: error.message }, { status: 402 });
      }
      throw error;
    }

    try {
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0 });
      const file = new File([buffer], fileName, { type: mimeType });
      const res = await openai.audio.transcriptions.create(
        {
          file,
          model: 'whisper-1',
          language: language ?? undefined,
        },
        { timeout: 55_000, maxRetries: 0 },
      );
      await finalizeGenerationCredit(creditChargeId, null);
      await maybeNotifyCreditsLow(userId);
      return NextResponse.json({ text: res.text });
    } catch (error) {
      await refundGenerationCredit(creditChargeId);
      console.error('Transcription failed', {
        userId,
        message: error instanceof Error ? error.message : String(error),
      });
      return NextResponse.json({ error: 'Transcription failed. Please try again.' }, { status: 502 });
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Invalid transcription request.' }, { status: 400 });
    }
    console.error('Transcription request failed', {
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Transcription failed. Please try again.' }, { status: 502 });
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
