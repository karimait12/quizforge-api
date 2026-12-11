import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin, supabaseForUser } from '@/lib/supabase-admin';
import { generateQuiz } from '@/lib/quiz/generate';
import { z } from 'zod';

export const maxDuration = 60;

const requestSchema = z.object({
  sourceType: z.enum(['pdf', 'text']),
  sourceKind: z.enum(['file', 'image', 'text', 'url', 'video']).optional(),
  sourceTitle: z.string().trim().max(160).optional(),
  sourceUrl: z.string().url().max(2048).optional(),
  text: z.string().max(400_000).optional(),
  filePath: z.string().max(512).optional(),
  language: z.enum(['auto', 'ar', 'fr', 'en']),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  questionCount: z.number().int().min(1).max(20).default(5),
  questionTypes: z
    .array(z.enum(['multiple_choice', 'true_false', 'short_answer']))
    .min(1)
    .max(3),
});

export async function POST(req: NextRequest) {
  let userId: string | null = null;
  const startedAt = Date.now();
  try {
    const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1].trim();
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const userClient = supabaseForUser(token);
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    userId = userData.user.id;

    const body = requestSchema.parse(await req.json());
    const { sourceType, text, filePath, sourceKind, sourceTitle, sourceUrl, language, difficulty, questionCount, questionTypes } = body;

    try {
      const result = await generateQuiz({
        userId,
        sourceType,
        sourceKind,
        sourceTitle,
        sourceUrl,
        text,
        filePath,
        language,
        difficulty,
        questionCount,
        questionTypes,
      });

      const { error: logError } = await supabaseAdmin.from('ai_usage_logs').insert({
        user_id: userId,
        provider: result.provider,
        model: result.model,
        request_type: 'quiz_generation',
        tokens_input: Math.ceil(String(text ?? '').length / 4),
        tokens_output: 0,
        estimated_cost_usd: 0,
        latency_ms: Date.now() - startedAt,
        status: 'success',
        error: result.fallbackPath ? `fallback: ${result.fallbackPath}` : undefined,
      });
      if (logError) console.warn('AI usage success log could not be saved', logError.message);

      return NextResponse.json(result);
    } catch (error: any) {
      const { error: logError } = await supabaseAdmin.from('ai_usage_logs').insert({
        user_id: userId,
        provider: process.env.AI_PROVIDER ?? 'gemini',
        model: process.env.AI_MODEL ?? 'unknown',
        request_type: 'quiz_generation',
        tokens_input: Math.ceil(String(text ?? '').length / 4),
        tokens_output: 0,
        estimated_cost_usd: 0,
        latency_ms: Date.now() - startedAt,
        status: 'failed',
        error: error?.message ?? 'Unknown error',
      });
      if (logError) console.warn('AI usage failure log could not be saved', logError.message);
      throw error;
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Invalid quiz generation request.', details: error.issues }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : 'Generation failed';
    const status = /usage limit/i.test(message)
      ? 402
      : /could not read enough text|question count must be a positive integer|insufficient content|source does not contain|too large|does not belong|topic or video/i.test(message)
        ? 422
        : /AI|provider|generation timed out/i.test(message)
          ? 502
          : 500;
    if (status >= 500) console.error('Quiz generation failed', { userId, elapsedMs: Date.now() - startedAt, message });
    return NextResponse.json({ error: message }, { status });
  }
}

// CORS preflight for browser clients (Expo web).
export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
