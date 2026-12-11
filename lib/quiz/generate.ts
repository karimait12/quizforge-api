import { supabaseAdmin } from '@/lib/supabase-admin';
import { generateWithFallback } from '@/lib/ai/fallback';
import { extractPdf } from '@/lib/pdf/extract';
import { analyzeSource } from '@/lib/study/analyze';
import {
  finalizeGenerationCredit,
  maybeNotifyCreditsLow,
  refundGenerationCredit,
  reserveGenerationCredit,
} from '@/lib/study/usage';
import { scheduleAutomation } from '@/lib/automations';
import { validateSourceText } from '@/lib/study/source-validation';
import { parseRequestedQuestionCount } from './schema';
import { z } from 'zod';

export const quizGenerationInputSchema = z.object({
  userId: z.string().uuid(),
  sourceType: z.enum(['pdf', 'text']),
  sourceKind: z.enum(['file', 'image', 'text', 'url', 'video']).optional(),
  sourceTitle: z.string().trim().max(160).optional(),
  sourceUrl: z.string().url().max(2048).optional(),
  text: z.string().max(400_000).optional(),
  fileBuffer: z.instanceof(Buffer).optional(),
  filePath: z.string().max(512).optional(),
  language: z.enum(['auto', 'ar', 'fr', 'en']),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  questionCount: z.number().int().min(1).max(20).default(5),
  questionTypes: z.array(z.enum(['multiple_choice', 'true_false', 'short_answer'])).min(1),
});

export type GenerateInput = z.input<typeof quizGenerationInputSchema>;

export function detectLanguage(text: string): 'ar' | 'fr' | 'en' {
  // Arabic script detection
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  // French heuristic: common accented characters / words
  if (/[àâçéèêëîïôûùüÿœæ]/i.test(text)) return 'fr';
  // Default to English
  return 'en';
}

async function removeIncompleteGeneration(quizId: string, sourceId: string, userId: string) {
  const { error: quizDeleteError } = await supabaseAdmin.from('quizzes').delete().eq('id', quizId);
  const { error: sourceDeleteError } = await supabaseAdmin
    .from('study_set_sources')
    .delete()
    .eq('id', sourceId);
  if (quizDeleteError || sourceDeleteError) {
    console.error('Could not clean up an incomplete quiz generation', {
      userId,
      quizId,
      sourceId,
      quizDeleteError: quizDeleteError?.message,
      sourceDeleteError: sourceDeleteError?.message,
    });
  }
}

export async function generateQuiz(raw: GenerateInput) {
  const input = quizGenerationInputSchema.parse(raw);

  if (
    input.text &&
    /^\s*Create (?:a comprehensive study set on the topic|a study set based on this video resource):/i.test(input.text)
  ) {
    throw new Error(
      'A topic or video link is not source material. Provide lesson text or a processed source with a transcript.'
    );
  }

  // 2. Extract text
  let text = input.text ?? '';
  let sourceFilePath: string | null = null;
  if (input.sourceType === 'pdf') {
    if (input.fileBuffer) {
      const extracted = await extractPdf(input.fileBuffer);
      text = extracted.text;
    } else if (input.filePath) {
      if (
        !input.filePath.startsWith(`${input.userId}/`) ||
        input.filePath.split('/').some((part) => part === '.' || part === '..')
      ) {
        throw new Error('The uploaded file does not belong to this user.');
      }
      // download from storage
      const { data, error } = await supabaseAdmin.storage.from('lessons').download(input.filePath);
      if (error || !data) throw new Error('Could not download uploaded file');
      const buf = Buffer.from(await data.arrayBuffer());
      const extracted = await extractPdf(buf);
      text = extracted.text;
      sourceFilePath = input.filePath;
    } else {
      throw new Error('No PDF content provided');
    }
  }

  text = validateSourceText(text);
  if (text.length > 400_000) {
    throw new Error('The extracted source is too large to process completely. Use a smaller document.');
  }
  if ((text.match(/[\p{L}\p{N}]{3,}/gu) ?? []).length < 8) {
    throw new Error('The source does not contain enough instructional content to ground a quiz.');
  }

  // 3. Free-tier enforcement: max 5 questions
  const { data: sub } = await supabaseAdmin
    .from('subscriptions')
    .select('plan')
    .eq('user_id', input.userId)
    .maybeSingle();
  const isPremium = sub?.plan === 'premium';
  const maxQ = isPremium ? 20 : 5;
  const count = Math.min(input.questionCount, maxQ);

  // 3b. Resolve language (auto-detect)
  const resolvedLanguage: 'ar' | 'fr' | 'en' =
    input.language === 'auto' ? detectLanguage(text) : input.language;

  // Reserve one credit BEFORE any paid AI call; refunded on any failure below.
  const creditChargeId = await reserveGenerationCredit(input.userId);

  try {
  // 4. Generate with AI provider fallback chain
  const result = await generateWithFallback({
    userId: input.userId,
    sourceType: input.sourceType,
    text,
    filePath: input.filePath,
    fileBuffer: input.fileBuffer,
    language: resolvedLanguage,
    difficulty: input.difficulty,
    questionCount: parseRequestedQuestionCount(count),
    questionTypes: input.questionTypes,
    maxDurationMs: 45_000, // respect serverless function maxDuration (60s cap) with headroom
  });

  const validated = result.validated;
  const provider = result.provider;
  const model = result.model;
  const fallbackPath = result.fallbackPath;

  // Reject duplicates by question text
  const seen = new Set<string>();
  const uniqueQuestions = validated.questions.filter((q) => {
    const key = q.questionText.toLowerCase().trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (uniqueQuestions.length === 0) {
    throw new Error('AI did not produce usable questions');
  }

  const analysis = analyzeSource({ text, fileName: input.sourceTitle ?? 'Study material' });
  const { data: source, error: sourceError } = await supabaseAdmin
    .from('study_set_sources')
    .insert({
      user_id: input.userId,
      title: (input.sourceTitle?.trim() || analysis.title).slice(0, 160),
      source_kind: input.sourceKind ?? (input.sourceType === 'pdf' ? 'file' : 'text'),
      source_url: input.sourceUrl ?? null,
      file_names: sourceFilePath ? [sourceFilePath.split('/').pop()] : [],
      storage_paths: sourceFilePath ? [sourceFilePath] : [],
      detected_language: resolvedLanguage,
      word_count: analysis.wordCount,
      analysis,
      extracted_text: text,
    })
    .select('id')
    .single();

  if (sourceError || !source) {
    throw new Error(sourceError?.message ?? 'Could not save the processed source.');
  }

  // 6. Persist quiz + questions
  const { data: quiz, error: quizErr } = await supabaseAdmin
    .from('quizzes')
    .insert({
      user_id: input.userId,
      title: validated.title,
      subject: validated.subject ?? null,
      source_type: input.sourceType,
      source_file_path: sourceFilePath,
      source_id: source.id,
      source_language: resolvedLanguage,
      difficulty: input.difficulty,
      question_count: uniqueQuestions.length,
      status: 'draft',
    })
    .select()
    .single();

  if (quizErr || !quiz) throw new Error(quizErr?.message ?? 'Failed to save quiz');

  const questionRows = uniqueQuestions.map((q, i) => ({
    quiz_id: quiz.id,
    question_text: q.questionText,
    question_type: q.questionType,
    options: q.options,
    correct_answer: q.correctAnswer,
    explanation: q.explanation,
    difficulty: q.difficulty,
    source_reference: q.sourceReference ?? null,
    position: i,
  }));

  const { error: qErr } = await supabaseAdmin.from('questions').insert(questionRows);
  if (qErr) {
    await removeIncompleteGeneration(quiz.id, source.id, input.userId);
    throw new Error(qErr.message);
  }

  const { error: readyError } = await supabaseAdmin
    .from('quizzes')
    .update({ status: 'ready' })
    .eq('id', quiz.id);
  if (readyError) {
    await removeIncompleteGeneration(quiz.id, source.id, input.userId);
    throw new Error(`Could not finalize the generated quiz: ${readyError.message}`);
  }

  const finalized = await finalizeGenerationCredit(creditChargeId, quiz.id);
  if (!finalized) {
    await removeIncompleteGeneration(quiz.id, source.id, input.userId);
    throw new Error('Could not verify your generation allowance. Please try again.');
  }
  await maybeNotifyCreditsLow(input.userId);
  void scheduleAutomation('generation_ready', input.userId);

  // 8. Clean up uploaded source file (saves storage; question-level source_reference is retained)
  if (sourceFilePath && process.env.DELETE_SOURCE_AFTER_PROCESSING !== 'false') {
    const { error: removeError } = await supabaseAdmin.storage.from('lessons').remove([sourceFilePath]);
    if (removeError) {
      console.warn('Processed quiz source cleanup failed', {
        userId: input.userId,
        sourceId: source.id,
        error: removeError.message,
      });
    } else {
      await supabaseAdmin.from('study_set_sources').update({ storage_paths: [] }).eq('id', source.id);
    }
    // Clear the stored path since the file is gone
    await supabaseAdmin
      .from('quizzes')
      .update({ source_file_path: null })
      .eq('id', quiz.id);
  }

  return { quizId: quiz.id, questionCount: uniqueQuestions.length, language: resolvedLanguage, provider, model, fallbackPath };
  } catch (error) {
    // Refunds only if still 'reserved'; a finalized charge is a no-op here.
    await refundGenerationCredit(creditChargeId);
    throw error;
  }
}
