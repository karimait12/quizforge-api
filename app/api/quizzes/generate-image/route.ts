import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';
import { extractImage } from '@/lib/study/extract';
import { generateQuiz } from '@/lib/quiz/generate';
import { checkRateLimit } from '@/lib/rate-limit';
import { z } from 'zod';

const requestSchema = z.object({
  imageBase64: z.string().min(1).max(14_000_000),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).default('image/jpeg'),
  title: z.string().trim().max(160).optional(),
  subject: z.string().trim().max(120).optional(),
  language: z.enum(['auto', 'ar', 'fr', 'en']).default('auto'),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  questionCount: z.number().int().min(1).max(20).default(5),
  questionTypes: z
    .array(z.enum(['multiple_choice', 'true_false', 'short_answer']))
    .min(1)
    .max(3)
    .default(['multiple_choice', 'true_false']),
});

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1].trim();
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const userClient = supabaseForUser(token);
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!(await checkRateLimit(userData.user.id, 'generate-image', 20))) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    const body = requestSchema.parse(await req.json());
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body.imageBase64)) {
      return NextResponse.json({ error: 'The image data is invalid.' }, { status: 400 });
    }
    const imageBuffer = Buffer.from(body.imageBase64, 'base64');
    const extracted = await extractImage(imageBuffer, body.mimeType);
    const result = await generateQuiz({
      userId: userData.user.id,
      sourceType: 'text',
      text: extracted.text,
      language: body.language,
      difficulty: body.difficulty,
      questionCount: body.questionCount,
      questionTypes: body.questionTypes,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Invalid image-generation request.', details: error.issues }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : 'Could not generate a quiz from this image.';
    const status = /usage limit/i.test(message) ? 402 : /could not read enough text|insufficient content|too large|image/i.test(message) ? 422 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
