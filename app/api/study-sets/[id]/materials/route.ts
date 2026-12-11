import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { generateMaterialContent, isStudyMethod, type StudyMethod } from '@/lib/study/materials';
import { synthesizePodcast, type PodcastSegment } from '@/lib/study/tts';
import { isSourceReferenceSupported } from '@/lib/study/grounding';
import {
  finalizeGenerationCredit,
  maybeNotifyCreditsLow,
  refundGenerationCredit,
  reserveGenerationCredit,
  UsageLimitError,
} from '@/lib/study/usage';
import { scheduleAutomation } from '@/lib/automations';
import { clampRequestedQuestionCount } from '@/lib/quiz/schema';
import {
  classifyMaterialGenerationError,
  MAX_SOURCE_TEXT_LENGTH,
  type MaterialErrorCode,
  type MaterialFailure,
} from '@/lib/study/material-errors';

export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

/** Every failure leaves this route as JSON, never a bare crash / HTML gateway page. */
function fail(failure: Pick<MaterialFailure, 'code' | 'message'> & { status: number; retryable?: boolean }) {
  return NextResponse.json(
    { error: { code: failure.code, message: failure.message }, retryable: failure.retryable ?? false },
    { status: failure.status },
  );
}

function failWith(code: MaterialErrorCode, message: string, status: number, retryable = false) {
  return fail({ code, message, status, retryable });
}

function normalizeLanguage(value: unknown, fallback: string): string {
  const code = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (/^[a-z]{2,8}$/.test(code)) return code;
  return /^[a-z]{2,8}$/.test(fallback) ? fallback : 'en';
}

function normalizeQuestionTypes(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length) return ['multiple_choice', 'true_false'];
  const mapped = value.map((item) => {
    const text = String(item).toLowerCase();
    if (text.includes('true')) return 'true_false';
    if (text.includes('short') || text.includes('written') || text.includes('open')) {
      return 'short_answer';
    }
    return 'multiple_choice';
  });
  return [...new Set(mapped)];
}

function normalizeConfig(method: StudyMethod, config: unknown): Record<string, unknown> {
  const source = config && typeof config === 'object' && !Array.isArray(config)
    ? { ...(config as Record<string, unknown>) }
    : {};

  if (method === 'quiz') {
    source.questionCount = clampRequestedQuestionCount(source.questionCount);
    const difficulty = String(source.difficulty ?? 'medium').toLowerCase();
    source.difficulty = ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'medium';
    source.questionTypes = normalizeQuestionTypes(source.questionTypes);
  }

  if (method === 'flashcards') {
    const count = Number(source.numberOfCards);
    source.numberOfCards = Number.isFinite(count) ? Math.max(1, Math.min(100, Math.round(count))) : 20;
  }

  if (method === 'written_questions') {
    const count = Number(source.numberOfQuestions);
    source.numberOfQuestions = Number.isFinite(count) ? Math.max(1, Math.min(40, Math.round(count))) : 8;
    source.questionTypes = Array.isArray(source.questionTypes) ? source.questionTypes.map(String) : [];
  }

  if (method === 'fill_in_the_blanks') {
    const count = Number(source.numberOfExercises);
    source.numberOfExercises = Number.isFinite(count) ? Math.max(1, Math.min(40, Math.round(count))) : 12;
  }

  return source;
}

export async function POST(req: NextRequest, { params }: Params) {
  let quizId: string | null = null;
  try {
    const token = req.headers.get('authorization')?.replace('Bearer ', '');
    if (!token) return failWith('invalid_request', 'Unauthorized', 401);

    const { id } = await params;
    quizId = id;
    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !userData.user) {
      return failWith('invalid_request', 'Unauthorized', 401);
    }
    const userId = userData.user.id;

    const body = (await req.json()) as {
      method?: unknown;
      language?: string;
      config?: unknown;
      action?: unknown;
      item?: unknown;
    };
    if (!isStudyMethod(body.method)) {
      return failWith('invalid_request', 'Unknown study method.', 400);
    }
    const method = body.method;

    const { data: quiz, error: quizError } = await supabaseAdmin
      .from('quizzes')
      .select('id, user_id, title, subject, language:study_language, source_id, material_kinds')
      .eq('id', id)
      .single();

    if (quizError || !quiz || quiz.user_id !== userId) {
      return failWith('not_found', 'Study set not found.', 404);
    }

    const isManualAdd = body.action === 'add_manual';
    if (!quiz.source_id && !isManualAdd) {
      return failWith(
        'conflict',
        'This study set has no processed source. Create a new study set first.',
        409,
      );
    }

    const sourceResult =
      !isManualAdd && quiz.source_id
        ? await supabaseAdmin
            .from('study_set_sources')
            .select('user_id, extracted_text, detected_language, title')
            .eq('id', quiz.source_id)
            .single()
        : { data: null, error: null };
    const { data: source, error: sourceError } = sourceResult;

    if (!isManualAdd && (sourceError || !source?.extracted_text || source.user_id !== userId)) {
      return failWith('not_found', 'The processed source is missing.', 404);
    }

    const language = normalizeLanguage(body.language ?? quiz.language, source?.detected_language ?? 'en');
    const config = normalizeConfig(method, body.config);
    if (body.action === 'add_manual') {
      if (method !== 'flashcards' && method !== 'notes') {
        return failWith('invalid_request', 'Manual entries support flashcards and notes only.', 400);
      }
      if (!body.item || typeof body.item !== 'object' || Array.isArray(body.item)) {
        return failWith('invalid_request', 'Enter the manual content before saving.', 400);
      }
      const item = body.item as Record<string, unknown>;
      const { data: currentMaterial, error: currentMaterialError } = await supabaseAdmin
        .from('study_set_materials')
        .select('content, config')
        .eq('quiz_id', id)
        .eq('method', method)
        .maybeSingle();
      if (currentMaterialError) {
        return failWith('internal_error', 'Could not load the existing material.', 500);
      }

      const currentContent =
        currentMaterial?.content && typeof currentMaterial.content === 'object'
          ? (currentMaterial.content as Record<string, unknown>)
          : {};
      let updatedContent: Record<string, unknown>;
      if (method === 'flashcards') {
        const front = typeof item.front === 'string' ? item.front.trim() : '';
        const back = typeof item.back === 'string' ? item.back.trim() : '';
        const hint = typeof item.hint === 'string' ? item.hint.trim() : '';
        if (!front || front.length > 1000 || !back || back.length > 2000 || hint.length > 500) {
          return failWith(
            'invalid_request',
            'Enter a front and back under the character limits before saving.',
            400,
          );
        }
        const cards = Array.isArray(currentContent.cards) ? currentContent.cards : [];
        updatedContent = {
          ...currentContent,
          title: currentContent.title ?? `Flashcards: ${quiz.title ?? 'Study set'}`,
          cards: [...cards, { front, back, hint, tags: ['Manual'] }],
        };
      } else {
        const heading = typeof item.heading === 'string' ? item.heading.trim() : '';
        const noteBody = typeof item.body === 'string' ? item.body.trim() : '';
        if (!heading || heading.length > 120 || !noteBody || noteBody.length > 6000) {
          return failWith(
            'invalid_request',
            'Enter a heading and note under the character limits before saving.',
            400,
          );
        }
        const sections = Array.isArray(currentContent.sections) ? currentContent.sections : [];
        updatedContent = {
          ...currentContent,
          title: currentContent.title ?? `Notes: ${quiz.title ?? 'Study set'}`,
          sections: [...sections, { heading, body: noteBody, bullets: [], definitions: [], examples: [] }],
        };
      }

      const { data: savedMaterial, error: saveError } = await supabaseAdmin
        .from('study_set_materials')
        .upsert(
          {
            quiz_id: id,
            user_id: userId,
            method,
            language,
            config: currentMaterial?.config ?? {},
            content: updatedContent,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'quiz_id,method' }
        )
        .select('*')
        .single();
      if (saveError || !savedMaterial) {
        return failWith('internal_error', saveError?.message ?? 'Could not save this material.', 500);
      }
      return NextResponse.json({ material: savedMaterial });
    }

    if (!source?.extracted_text) {
      return failWith('not_found', 'The processed source is missing.', 404);
    }
    if (source.extracted_text.length > MAX_SOURCE_TEXT_LENGTH) {
      return failWith(
        'source_too_large',
        'This source is too large to generate from. Try a smaller file or split it into several Study Sets.',
        413,
      );
    }

    // Log/correlate retries with the existing material row (if any). The row
    // itself is upserted on (quiz_id, method), so retries never create duplicates.
    const { data: existingMaterialRow } = await supabaseAdmin
      .from('study_set_materials')
      .select('id')
      .eq('quiz_id', id)
      .eq('method', method)
      .maybeSingle();
    const knownMaterialId = existingMaterialRow?.id ?? null;

    const appendItems = config.appendItems === true || config.appendQuestions === true;
    delete config.appendItems;
    delete config.appendQuestions;

    // Keep the existing product policy for the free tier: a quiz holds at most
    // 5 questions. Other material types have no legacy cap.
    const { data: subscription } = await supabaseAdmin
      .from('subscriptions')
      .select('plan')
      .eq('user_id', userId)
      .maybeSingle();
    const isPremium = subscription?.plan === 'premium';
    const requestedQuestionCount =
      method === 'quiz' ? clampRequestedQuestionCount(config.questionCount) : null;
    let quizCountCapped = false;
    if (method === 'quiz' && !isPremium) {
      quizCountCapped = (requestedQuestionCount ?? 0) > 5;
      config.questionCount = Math.min(requestedQuestionCount ?? 5, 5);
    }

    let content: Record<string, unknown>;
    let previousQuestionCount = 0;
    if (method === 'quiz' && appendItems) {
      const { data: existingQuestions, error: existingQuestionsError } = await supabaseAdmin
        .from('questions')
        .select('id')
        .eq('quiz_id', id);
      if (existingQuestionsError) {
        return failWith('internal_error', 'Could not load the existing quiz questions.', 500);
      }
      previousQuestionCount = existingQuestions?.length ?? 0;
    }
    let previousContent: Record<string, unknown> = {};
    if (appendItems) {
      const { data: previousMaterial, error: previousMaterialError } = await supabaseAdmin
        .from('study_set_materials')
        .select('content')
        .eq('quiz_id', id)
        .eq('method', method)
        .maybeSingle();
      if (previousMaterialError) {
        return failWith('internal_error', 'Could not load the existing material.', 500);
      }
      previousContent =
        previousMaterial?.content && typeof previousMaterial.content === 'object'
          ? (previousMaterial.content as Record<string, unknown>)
          : {};
    }

    // Reserve one credit per generation BEFORE the paid AI call; refunded
    // on any failure below. Each call charges separately (per-request key),
    // including regenerations and podcast TTS.
    let creditChargeId = '';
    try {
      creditChargeId = await reserveGenerationCredit(userId);
    } catch (error) {
      if (error instanceof UsageLimitError) {
        return failWith('usage_limit', error.message, 402);
      }
      throw error;
    }

    const generationStartedAt = Date.now();
    try {
      content = await generateMaterialContent(
        {
          method,
          text: source.extracted_text,
          language,
          title: quiz.title ?? source.title ?? undefined,
          subject: quiz.subject ?? undefined,
          config,
        },
        method === 'quiz'
          ? {
              // Persist partial progress after each batch so a failure on a
              // later batch does not lose earlier questions. The row is
              // upserted on (quiz_id, method); retries never duplicate it.
              onPartialQuestions: async (questions) => {
                try {
                  const previousQuestions =
                    appendItems && Array.isArray(previousContent.questions)
                      ? previousContent.questions
                      : [];
                  await supabaseAdmin.from('study_set_materials').upsert(
                    {
                      quiz_id: id,
                      user_id: userId,
                      method,
                      language,
                      config,
                      content: {
                        title: quiz.title ?? 'Study set',
                        questions: [...previousQuestions, ...questions],
                      },
                      audio_path: null,
                      updated_at: new Date().toISOString(),
                    },
                    { onConflict: 'quiz_id,method' }
                  );
                } catch (partialError) {
                  console.error('[materials] partial-progress save failed', {
                    quizId: id,
                    materialId: knownMaterialId,
                    method,
                    error: partialError instanceof Error ? partialError.message : String(partialError),
                  });
                }
              },
            }
          : {}
      );
    } catch (error) {
      await refundGenerationCredit(creditChargeId);
      const failure = classifyMaterialGenerationError(error);
      console.error('[materials] generation failed', {
        quizId: id,
        materialId: knownMaterialId,
        method,
        sourceChars: source.extracted_text.length,
        code: failure.code,
        status: failure.status,
        message: error instanceof Error ? error.message : String(error),
      });
      return fail(failure);
    }

    const generationWarning = typeof content.warning === 'string' ? content.warning : null;
    delete content.warning;

    const newlyGeneratedQuestions =
      method === 'quiz' && Array.isArray(content.questions) ? content.questions : [];

    if (method === 'quiz' && appendItems) {
      const maxTotalQuestions = isPremium ? 50 : 5;
      if (previousQuestionCount + newlyGeneratedQuestions.length > maxTotalQuestions) {
        await refundGenerationCredit(creditChargeId);
        return failWith(
          'invalid_request',
          `This study set already holds the maximum of ${maxTotalQuestions} questions.`,
          422,
        );
      }
    }
    if (appendItems) {
      const arrayKey =
        method === 'quiz'
          ? 'questions'
          : method === 'written_questions'
            ? 'questions'
            : method === 'fill_in_the_blanks'
              ? 'exercises'
              : null;
      if (arrayKey) {
        const previousItems = Array.isArray(previousContent[arrayKey]) ? previousContent[arrayKey] : [];
        const generatedItems = Array.isArray(content[arrayKey]) ? content[arrayKey] : [];
        content = {
          ...previousContent,
          ...content,
          [arrayKey]: [...previousItems, ...generatedItems],
        };
      }
    }

    let questionRows: Record<string, unknown>[] = [];
    if (method === 'quiz') {
      const questions = appendItems
        ? newlyGeneratedQuestions
        : Array.isArray(content.questions)
          ? content.questions
          : [];
      if (!questions.length) {
        await refundGenerationCredit(creditChargeId);
        return failWith(
          'ai_validation_failed',
          'The source did not support any quiz questions. Add more learning material.',
          422,
          true,
        );
      }
      if (questions.some((question) => {
        const item = question as Record<string, unknown>;
        return (
          typeof item.questionText !== 'string' ||
          !item.questionText.trim() ||
          typeof item.correctAnswer !== 'string' ||
          !item.correctAnswer.trim() ||
          typeof item.explanation !== 'string' ||
          !item.explanation.trim() ||
          !isSourceReferenceSupported(source.extracted_text, item.sourceReference)
        );
      })) {
        await refundGenerationCredit(creditChargeId);
        return failWith(
          'ai_validation_failed',
          'The generated quiz contained incomplete or ungrounded questions. Please retry.',
          502,
          true,
        );
      }
      questionRows = questions.map((question, index) => {
        const item = question as Record<string, unknown>;
        return {
          quiz_id: id,
          question_text: String(item.questionText).trim(),
          question_type: String(item.questionType),
          options: (item.options as string[]).map(String),
          correct_answer: String(item.correctAnswer).trim(),
          explanation: String(item.explanation).trim(),
          difficulty: String(item.difficulty),
          source_reference: String(item.sourceReference),
          position: previousQuestionCount + index + 1,
        };
      });
    }

    await maybeNotifyCreditsLow(userId);

    const finalized = await finalizeGenerationCredit(creditChargeId, id);
    if (!finalized) {
      await refundGenerationCredit(creditChargeId);
      return failWith(
        'internal_error',
        'Could not verify your generation allowance. Please try again.',
        500,
        true,
      );
    }

    let audioPath: string | null = null;
    if (method === 'podcast') {
      const segments = Array.isArray(content.segments)
        ? (content.segments as PodcastSegment[])
        : [];
      const audio = await synthesizePodcast({ userId, quizId: id, segments });
      audioPath = audio?.path ?? null;
      content = { ...content, hasAudio: Boolean(audioPath) };
    }

    const { data: material, error: materialError } = await supabaseAdmin
      .from('study_set_materials')
      .upsert(
        {
          quiz_id: id,
          user_id: userId,
          method,
          language,
          config,
          content,
          audio_path: audioPath,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'quiz_id,method' }
      )
      .select('*')
      .single();

    if (materialError || !material) {
      return failWith(
        'internal_error',
        materialError?.message ?? 'Could not save the generated material.',
        500,
      );
    }

    let questionCount: number | null = null;
    if (method === 'quiz') {
      if (!appendItems) {
        const { error: deleteError } = await supabaseAdmin.from('questions').delete().eq('quiz_id', id);
        if (deleteError) {
          return failWith(
            'internal_error',
            `Could not replace the quiz questions: ${deleteError.message}`,
            500,
          );
        }
      }
      if (questionRows.length) {
        const { error: insertError } = await supabaseAdmin.from('questions').insert(questionRows);
        if (insertError) {
          return failWith(
            'internal_error',
            `Generated the quiz but could not save its questions: ${insertError.message}`,
            500,
          );
        }
      }
      questionCount = previousQuestionCount + questionRows.length;
    }

    const existingKinds = Array.isArray(quiz.material_kinds) ? quiz.material_kinds.map(String) : [];
    const materialKinds = [...new Set([...existingKinds, method])];

    const quizUpdate: Record<string, unknown> = {
      status: 'ready',
      updated_at: new Date().toISOString(),
      material_kinds: materialKinds,
      study_language: language,
    };
    if (method === 'quiz') {
      quizUpdate.question_count = Math.max(1, questionCount ?? 1);
      quizUpdate.difficulty = config.difficulty ?? 'medium';
    } else if (!isPremium) {
      // question_count has a non-zero constraint; keep it at the quiz count or 1.
      quizUpdate.question_count = Math.max(1, Number(quizUpdate.question_count ?? 1));
    }

    const { error: updateError } = await supabaseAdmin.from('quizzes').update(quizUpdate).eq('id', id);
    if (updateError) {
      return failWith(
        'internal_error',
        `Could not finalize the study set: ${updateError.message}`,
        500,
      );
    }

    void scheduleAutomation('generation_ready', userId);

    // Additive response fields: clients may show `warning` as a non-blocking
    // notice when fewer questions were returned than requested (short
    // material, free-plan cap, or a partial generation).
    const returnedQuestionCount =
      method === 'quiz' ? newlyGeneratedQuestions.length : null;
    const finalWarning =
      [
        generationWarning,
        quizCountCapped ? 'Free plan includes up to 5 questions per quiz.' : null,
      ]
        .filter(Boolean)
        .join(' ') || null;

    console.info('[materials] generated', {
      quizId: id,
      materialId: material.id ?? knownMaterialId,
      userId,
      method,
      requestedCount: requestedQuestionCount,
      returnedCount: returnedQuestionCount,
      warning: finalWarning,
      sourceChars: source.extracted_text.length,
      latencyMs: Date.now() - generationStartedAt,
    });

    return NextResponse.json({
      method,
      material: {
        ...material,
        content,
        audio_path: audioPath,
      },
      questionCount,
      requestedCount: requestedQuestionCount,
      returnedCount: returnedQuestionCount,
      warning: finalWarning,
      language,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not generate this material.';
    if (error instanceof UsageLimitError) {
      return failWith('usage_limit', error.message, 402);
    }
    if (/question count must be a positive integer/i.test(message)) {
      return failWith('invalid_request', message, 400);
    }
    const failure = classifyMaterialGenerationError(error);
    console.error('[materials] unexpected failure', {
      quizId,
      message,
      code: failure.code,
      status: failure.status,
    });
    // AI failures are handled inside; anything landing here is a DB/storage or
    // unexpected error and must never leak a raw 502/HTML gateway response.
    return failWith(
      'internal_error',
      'Our server hit a temporary problem while saving this material. Please retry.',
      500,
      true,
    );
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
