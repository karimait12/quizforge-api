import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { generateStructuredWithFallback } from '@/lib/ai/fallback';
import { extractDocument } from '@/lib/study/extract';
import { MAX_UPLOAD_BYTES } from '@/lib/pdf/extract';
import {
  buildSolvePrompt,
  parseSolveResponse,
  solveResponseSchema,
} from '@/lib/solve/schema';
import { checkRateLimit } from '@/lib/rate-limit';

export const maxDuration = 60;

const recognizeRequestSchema = z.object({
  action: z.literal('recognize'),
  storagePath: z.string().trim().min(1).max(500),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(120).optional(),
});

const solveRequestSchema = z.object({
  action: z.literal('solve'),
  questionText: z.string().trim().min(3).max(20_000),
  explainSimply: z.boolean().default(false),
});

const requestSchema = z.discriminatedUnion('action', [
  recognizeRequestSchema,
  solveRequestSchema,
]);

function statusFor(error: unknown): number {
  const message = error instanceof Error ? error.message : '';
  if (/could not (?:read|extract)|not enough|not contain enough|readable|empty|unsupported|too large|too long|corrupted|unreadable|scanned/i.test(message)) {
    return 422;
  }
  return 502;
}

export async function POST(req: NextRequest) {
  let userId: string | null = null;
  let action: string | null = null;
  try {
    const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1].trim();
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    userId = userData.user.id;

    const body = requestSchema.parse(await req.json());
    action = body.action;

    if (!(await checkRateLimit(userId, 'solve', 20))) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    if (body.action === 'recognize') {
      if (
        !body.storagePath.startsWith(`${userId}/`) ||
        body.storagePath.split('/').some((part) => part === '.' || part === '..')
      ) {
        return NextResponse.json({ error: 'Invalid uploaded file reference.' }, { status: 400 });
      }

      const { data: blob, error: downloadError } = await supabaseAdmin.storage
        .from('lessons')
        .download(body.storagePath);
      if (downloadError || !blob) {
        return NextResponse.json(
          { error: 'Could not read the uploaded file. Please upload it again.' },
          { status: 400 }
        );
      }

      const buffer = Buffer.from(await blob.arrayBuffer());
      if (!buffer.length || buffer.length > MAX_UPLOAD_BYTES) {
        const { error: cleanupError } = await supabaseAdmin.storage
          .from('lessons')
          .remove([body.storagePath]);
        if (cleanupError) {
          console.warn('Could not remove invalid Solve upload', {
            userId,
            storagePath: body.storagePath,
            message: cleanupError.message,
          });
        }
        return NextResponse.json({ error: 'Files must be between 1 byte and 10 MB.' }, { status: 413 });
      }

      let extracted;
      try {
        extracted = await extractDocument({
          fileName: body.fileName,
          mimeType: body.mimeType,
          buffer,
        });
      } finally {
        const { error: cleanupError } = await supabaseAdmin.storage
          .from('lessons')
          .remove([body.storagePath]);
        if (cleanupError) {
          console.warn('Could not remove temporary Solve upload', {
            userId,
            storagePath: body.storagePath,
            message: cleanupError.message,
          });
        }
      }

      const questionText = extracted.text.trim();
      if (questionText.length < 3) {
        return NextResponse.json(
          { error: 'Could not read enough text. Try a clearer photo or paste the question.' },
          { status: 422 }
        );
      }
      if (questionText.length > 20_000) {
        return NextResponse.json(
          { error: 'This document has too much text to review. Upload a smaller file or paste only the question.' },
          { status: 413 }
        );
      }
      return NextResponse.json({ questionText, kind: extracted.kind });
    }

    const questionText = body.questionText.trim();
    const prompt = buildSolvePrompt(questionText, body.explainSimply);
    const result = await generateStructuredWithFallback({
      prompt,
      parse: parseSolveResponse,
      responseSchema: solveResponseSchema,
      strictRetryPrompt:
        `${prompt}\n\n` +
        'Correct your previous response to match the JSON schema exactly. Return at least one step and a non-empty final answer.',
      maxDurationMs: 55_000,
      providerTimeoutMs: 40_000,
      maxOutputTokens: 5_000,
      validationFailureMessage:
        'The solver could not create a valid solution. Please rephrase the problem and try again.',
    });
    return NextResponse.json(result.validated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Enter a question or choose a supported image or document.' }, { status: 400 });
    }

    const message = error instanceof Error ? error.message : 'Solve request failed.';
    console.error('Solve request failed', {
      userId,
      action,
      message,
    });
    if (/unauthorized/i.test(message)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (action === 'recognize') {
      return NextResponse.json(
        {
          error: /could not (?:read|extract)|not enough|no pdf content|readable|empty/i.test(message)
            ? 'Could not read enough text from this material. For scanned PDFs, try a clear photo of the question.'
            : 'Could not read this file. Please try again.',
        },
        { status: statusFor(error) }
      );
    }

    return NextResponse.json(
      { error: 'Problem solving is temporarily unavailable. Please try again.' },
      { status: 502 }
    );
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
