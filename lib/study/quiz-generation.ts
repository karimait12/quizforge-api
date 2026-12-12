// Quiz question generation: feasible-count estimation, batched model calls
// with cross-batch context spread, per-item validation, dedupe, top-up
// rounds, server-side option shuffling, and partial-progress reporting.
//
// The model is asked for the shape defined in ../quiz/schema.ts
// (modelQuizOutputSchema, prompted by ./quiz-prompt.ts) and each item is
// transformed into the internal question shape used by the rest of the app:
// { questionText, questionType, options, correctAnswer, explanation,
//   difficulty, sourceReference }.

import { z } from 'zod';
import { parseAiJson } from '@/lib/ai/json';
import { generateStructuredWithFallback } from '@/lib/ai/fallback';
import {
  buildQuizModelResponseSchema,
  clampRequestedQuestionCount,
  MAX_QUESTION_COUNT,
  modelQuizOutputSchema,
  questionSchema as quizQuestionSchema,
  reviewOutputSchema,
  type ModelQuizOutput,
  type ReviewOutput,
} from '@/lib/quiz/schema';
import { resolveSourceReference, sampleSourceText } from './grounding';
import {
  buildQuizPrompt,
  buildQuizReviewPrompt,
  type QuizPromptDifficultyMix,
  type QuizReviewQuestion,
} from './quiz-prompt';

export const QUIZ_BATCH_SIZE = 10;
export const QUIZ_MAX_TOPUP_ROUNDS = 6;
/** Overall generation budget; route maxDuration is 120s, leave DB-write margin. */
const DEFAULT_DEADLINE_MS = 110_000;
const PER_BATCH_MAX_DURATION_MS = 60_000;
const PER_PROVIDER_TIMEOUT_MS = 20_000;
/** Chars of material per supported question, for feasibility estimation. */
const CHARS_PER_QUESTION = 600;
const LONG_TEXT_THRESHOLD = 8_000;

export type QuizGenerationErrorCode = 'AI_INVALID_OUTPUT' | 'AI_TIMEOUT' | 'INSUFFICIENT_MATERIAL';

export class QuizGenerationError extends Error {
  readonly code: QuizGenerationErrorCode;
  constructor(code: QuizGenerationErrorCode, message: string) {
    super(message);
    this.name = 'QuizGenerationError';
    this.code = code;
  }
}

export type InternalQuizQuestion = z.infer<typeof quizQuestionSchema>;

export type QuizBatchArgs = {
  prompt: string;
  count: number;
  chunkIndex: number;
  chunkCount: number;
};

export type QuizBatchResult = { output: ModelQuizOutput; model: string };

export type QuizReviewResult = { output: ReviewOutput; model: string };

export type QuizGenerationDeps = {
  /** Seam for tests: replaces the real provider call. Default uses the fallback chain. */
  generateBatch?: (args: QuizBatchArgs) => Promise<QuizBatchResult>;
  /** Seam for tests: replaces the reviewer-pass provider call. */
  reviewBatch?: (args: { prompt: string; questions: QuizReviewQuestion[] }) => Promise<QuizReviewResult>;
  rng?: () => number;
  now?: () => number;
  deadlineMs?: number;
};

export type QuizGenerationInput = {
  /** Full extracted source text (grounding is checked against this). */
  text: string;
  language: string;
  title?: string;
  subject?: string;
  /** 'easy' | 'medium' | 'hard' base preference, biasing the mix. */
  difficulty?: string;
  /** Internal types: 'multiple_choice' | 'true_false' | 'short_answer'. */
  questionTypes?: string[];
  requestedCount?: unknown;
  customInstructions?: string;
  /** Invoked after each successful batch with the questions so far. */
  onPartial?: (questions: InternalQuizQuestion[]) => void | Promise<void>;
  /**
   * Optional second pass (config flag `reviewQuestions`): a reviewer call
   * flags recall-only / implausible-distractor / unsupported questions and
   * only those are regenerated (max 1 round). Off by default.
   */
  reviewPass?: boolean;
};

export type QuizGenerationResult = {
  questions: InternalQuizQuestion[];
  requestedCount: number;
  targetCount: number;
  returnedCount: number;
  droppedCount: number;
  duplicateCount: number;
  warning: string | null;
  modelsUsed: string[];
  latencyMs: number;
};

/** Rough estimate of how many good questions a text can support. */
export function estimateSupportedQuestionCount(text: string): number {
  const length = text.trim().length;
  return Math.max(1, Math.min(MAX_QUESTION_COUNT, Math.floor(length / CHARS_PER_QUESTION)));
}

/**
 * Difficulty distribution per batch size, biased by the chosen base
 * difficulty. Default (medium): 20% easy, 50% medium (apply/analyze),
 * 30% hard (evaluate/multi-step reasoning).
 */
export function difficultyMixFor(count: number, base: string = 'medium'): QuizPromptDifficultyMix {
  const weights =
    base === 'easy'
      ? { easy: 0.5, medium: 0.35, hard: 0.15 }
      : base === 'hard'
        ? { easy: 0.1, medium: 0.4, hard: 0.5 }
        : { easy: 0.2, medium: 0.5, hard: 0.3 };
  const easy = Math.round(count * weights.easy);
  const hard = Math.round(count * weights.hard);
  const medium = Math.max(0, count - easy - hard);
  return { easy, medium, hard };
}

export function normalizeQuestionKey(text: string): string {
  return text
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(text: string): Set<string> {
  return new Set(normalizeQuestionKey(text).split(' ').filter(Boolean));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Drop exact (normalized) and near-duplicate stems. Returns kept + counts. */
export function dedupeQuestions<T extends { questionText: string }>(
  items: T[]
): { kept: T[]; duplicateCount: number } {
  const kept: T[] = [];
  const seenKeys = new Set<string>();
  const seenTokens: Set<string>[] = [];
  let duplicateCount = 0;
  for (const item of items) {
    const key = normalizeQuestionKey(item.questionText);
    const tokens = tokenSet(item.questionText);
    const isDuplicate =
      seenKeys.has(key) || seenTokens.some((previous) => jaccard(tokens, previous) >= 0.8);
    if (isDuplicate) {
      duplicateCount += 1;
      continue;
    }
    seenKeys.add(key);
    seenTokens.push(tokens);
    kept.push(item);
  }
  return { kept, duplicateCount };
}

function shuffleOptions<T>(options: T[], rng: () => number): T[] {
  const shuffled = [...options];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

const modelItemSchema = modelQuizOutputSchema.shape.questions.element;

/**
 * Validate one model item and transform it into the internal shape.
 * Returns null for any item that must be dropped (bad structure, bad
 * correct_index, non-unique options, unsupported source quote, …).
 * Multiple-choice options are shuffled server-side after validation;
 * the correct answer is tracked by text, so shuffling cannot corrupt it.
 */
export function transformModelQuestion(
  raw: unknown,
  fullText: string,
  rng: () => number = Math.random
): InternalQuizQuestion | null {
  const parsed = modelItemSchema.safeParse(raw);
  if (!parsed.success) return null;
  const item = parsed.data;

  if (item.correct_index < 0 || item.correct_index >= item.options.length) return null;
  // Accept a lightly paraphrased quote by resolving it to a verbatim source
  // sentence; otherwise drop the item. This keeps grounded questions instead
  // of silently shrinking the requested count.
  const sourceReference = resolveSourceReference(fullText, item.source_quote);
  if (!sourceReference) return null;

  const uniqueOptions = new Set(item.options.map((option) => option.trim().toLocaleLowerCase()));
  if (uniqueOptions.size !== item.options.length) return null;

  // Cheap deterministic plausibility guards (the prompt asks for them; the
  // optional reviewer pass catches the rest). Questions should stay concise.
  const wordCount = item.question.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount > 60) return null;
  if (item.options.some((option) => /^(all|none) of the above\.?$/i.test(option.trim()))) return null;
  if (item.type === 'multiple_choice') {
    const lengths = item.options.map((option) => option.trim().length);
    if (Math.max(...lengths) > 3.5 * Math.min(...lengths)) return null;
    const absoluteRe = /\b(always|never|everything|nothing)\b/i;
    const correctOption = item.options[item.correct_index];
    if (
      !absoluteRe.test(correctOption) &&
      item.options.some((option, i) => i !== item.correct_index && absoluteRe.test(option))
    ) {
      return null;
    }
  }

  let internal: Record<string, unknown>;
  if (item.type === 'multiple_choice') {
    if (item.options.length !== 4) return null;
    const correctAnswer = item.options[item.correct_index];
    internal = {
      questionText: item.question,
      questionType: 'multiple_choice',
      options: shuffleOptions(item.options, rng),
      correctAnswer,
      explanation: item.explanation,
      difficulty: item.difficulty,
      sourceReference,
    };
  } else if (item.type === 'true_false') {
    const normalized = item.options.map((option) => option.trim().toLocaleLowerCase());
    if (item.options.length !== 2 || !normalized.includes('true') || !normalized.includes('false')) {
      return null;
    }
    internal = {
      questionText: item.question,
      questionType: 'true_false',
      options: ['True', 'False'],
      correctAnswer: normalized[item.correct_index] === 'true' ? 'True' : 'False',
      explanation: item.explanation,
      difficulty: item.difficulty,
      sourceReference,
    };
  } else {
    // fill_blank → short_answer; the single option carries the answer.
    if (!/_{3,}/.test(item.question)) return null;
    internal = {
      questionText: item.question,
      questionType: 'short_answer',
      options: [],
      correctAnswer: item.options[item.correct_index],
      explanation: item.explanation,
      difficulty: item.difficulty,
      sourceReference,
    };
  }

  const validated = quizQuestionSchema.safeParse(internal);
  return validated.success ? validated.data : null;
}

function chunkTextForBatch(fullText: string, batchIndex: number, batchCount: number): string {
  if (batchCount <= 1 || fullText.length <= LONG_TEXT_THRESHOLD) {
    return sampleSourceText(fullText, 16_000);
  }
  const segmentLength = Math.ceil(fullText.length / batchCount);
  const start = batchIndex * segmentLength;
  const segment = batchIndex === batchCount - 1 ? fullText.slice(start) : fullText.slice(start, start + segmentLength);
  return sampleSourceText(segment, 12_000);
}

export function toPromptTypes(questionTypes: string[] | undefined): string[] {
  const allowed = new Set<string>();
  for (const type of questionTypes ?? []) {
    if (type === 'multiple_choice' || type === 'true_false') allowed.add(type);
    else if (type === 'short_answer' || type === 'fill_blank' || type === 'fill_in_the_blank') {
      allowed.add('fill_blank');
    }
  }
  return allowed.size ? [...allowed] : ['multiple_choice'];
}

async function defaultGenerateBatch(args: QuizBatchArgs): Promise<QuizBatchResult> {
  const result = await generateStructuredWithFallback({
    prompt: args.prompt,
    maxDurationMs: PER_BATCH_MAX_DURATION_MS,
    providerTimeoutMs: PER_PROVIDER_TIMEOUT_MS,
    // Gemini 3.x spends part of this budget on "thinking" tokens, so the old
    // count * 600 / 8192 cap regularly truncated a 10-question batch mid-JSON.
    // Budget generously per item; the provider/route timeouts still bound cost.
    maxOutputTokens: Math.min(16384, Math.max(4096, args.count * 1200)),
    requestedCount: args.count,
    strictRetryPrompt: `${args.prompt}\n\nYou MUST return exactly ${args.count} questions in a non-empty "questions" array. Never return an empty array. Return complete valid JSON only.`,
    validationFailureMessage:
      "The AI couldn't generate usable questions from this material. Please try again or add more content.",
    responseSchema: buildQuizModelResponseSchema(args.count),
    parse(response: string) {
      return modelQuizOutputSchema.parse(parseAiJson(response));
    },
  });
  return { output: result.validated, model: `${result.provider}:${result.model}` };
}

async function defaultReviewBatch(args: {
  prompt: string;
  questions: QuizReviewQuestion[];
}): Promise<QuizReviewResult> {
  const result = await generateStructuredWithFallback({
    prompt: args.prompt,
    maxDurationMs: 30_000,
    providerTimeoutMs: 15_000,
    responseSchema: {
      type: 'object',
      properties: {
        flagged: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              index: { type: 'integer', minimum: 1 },
              reason: { type: 'string', minLength: 1 },
            },
            required: ['index', 'reason'],
            additionalProperties: false,
          },
        },
      },
      required: ['flagged'],
      additionalProperties: false,
    },
    parse(response: string) {
      return reviewOutputSchema.parse(parseAiJson(response));
    },
  });
  return { output: result.validated, model: `${result.provider}:${result.model}` };
}

export async function generateQuizQuestions(
  input: QuizGenerationInput,
  deps: QuizGenerationDeps = {}
): Promise<QuizGenerationResult> {
  const startedAt = (deps.now ?? Date.now)();
  const deadlineMs = deps.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const generateBatch = deps.generateBatch ?? defaultGenerateBatch;
  const rng = deps.rng ?? Math.random;
  const fullText = input.text;

  // Honor the exact requested count. If the source cannot support that many
  // grounded questions, the top-up rounds and final warning report the shortfall
  // instead of silently reducing the target before generation starts.
  const requestedCount = clampRequestedQuestionCount(input.requestedCount);
  const targetCount = requestedCount;

  const baseDifficulty = ['easy', 'medium', 'hard'].includes(String(input.difficulty ?? '').toLowerCase())
    ? String(input.difficulty).toLowerCase()
    : 'medium';
  const promptTypes = toPromptTypes(input.questionTypes);

  const collected: InternalQuizQuestion[] = [];
  const modelsUsed = new Set<string>();
  let droppedCount = 0;
  let duplicateCount = 0;
  let lastError: unknown = null;
  let failedBatch: string | null = null;

  const plannedBatches = Math.max(1, Math.ceil(targetCount / QUIZ_BATCH_SIZE));
  const batchSizes: number[] = [];
  for (let offset = 0; offset < targetCount; offset += QUIZ_BATCH_SIZE) {
    batchSizes.push(Math.min(QUIZ_BATCH_SIZE, targetCount - offset));
  }

  const runBatch = async (args: {
    count: number;
    materialText: string;
    chunkIndex: number;
    chunkCount: number;
  }): Promise<boolean> => {
    const prompt = buildQuizPrompt({
      materialText: args.materialText,
      count: args.count,
      difficultyMix: difficultyMixFor(args.count, baseDifficulty),
      types: promptTypes,
      existingQuestions: collected.map((q) => q.questionText),
      outputLanguage: input.language,
      title: input.title,
      subject: input.subject,
      customInstructions: input.customInstructions,
      chunkIndex: args.chunkIndex,
      chunkCount: args.chunkCount,
    });
    const before = collected.length;
    const result = await generateBatch({
      prompt,
      count: args.count,
      chunkIndex: args.chunkIndex,
      chunkCount: args.chunkCount,
    });
    if (result.model) modelsUsed.add(result.model);

    const items = result.output.questions ?? [];
    const transformed: InternalQuizQuestion[] = [];
    for (const raw of items) {
      const question = transformModelQuestion(raw, fullText, rng);
      if (question) transformed.push(question);
      else droppedCount += 1;
    }
    const merged = dedupeQuestions([...collected, ...transformed]);
    const addedCount = merged.kept.length - collected.length;
    duplicateCount += Math.max(0, transformed.length - addedCount);
    collected.length = 0;
    collected.push(...merged.kept);

    console.info('[quiz-generation] batch', {
      chunkIndex: args.chunkIndex,
      requestedInBatch: args.count,
      returnedByModel: items.length,
      keptTotal: collected.length,
      droppedTotal: droppedCount,
      duplicatesTotal: duplicateCount,
      model: result.model ?? null,
    });

    if (collected.length > before && input.onPartial) {
      try {
        await input.onPartial([...collected]);
      } catch (error) {
        console.error('[quiz-generation] partial-progress save failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return collected.length > before;
  };

  // Planned batches: count distributed across material chunks.
  for (let index = 0; index < batchSizes.length; index += 1) {
    if (collected.length >= targetCount) break;
    if ((deps.now ?? Date.now)() - startedAt > deadlineMs) {
      failedBatch = 'timeout';
      break;
    }
    try {
      await runBatch({
        count: Math.min(batchSizes[index], targetCount - collected.length),
        materialText: chunkTextForBatch(fullText, index, plannedBatches),
        chunkIndex: index,
        chunkCount: plannedBatches,
      });
      // A batch that produced nothing usable is retried via top-up below.
    } catch (error) {
      lastError = error;
      failedBatch = error instanceof Error && /timeout|timed out/i.test(error.message) ? 'timeout' : 'error';
      // Keep going only if we have nothing yet and batches remain; a
      // mid-generation failure stops here and returns the partial set.
      if (collected.length > 0) break;
    }
  }

  // Top-up rounds: ask again for the deficit over the whole sampled text.
  // Skipped after a timeout — retrying immediately would likely time out again.
  for (
    let round = 0;
    round < QUIZ_MAX_TOPUP_ROUNDS && collected.length < targetCount && failedBatch !== 'timeout';
    round += 1
  ) {
    if ((deps.now ?? Date.now)() - startedAt > deadlineMs) {
      failedBatch = 'timeout';
      break;
    }
    const deficit = targetCount - collected.length;
    const count = Math.min(QUIZ_BATCH_SIZE, deficit);
    try {
      const before = collected.length;
      await runBatch({
        count,
        materialText: sampleSourceText(fullText, 16_000),
        chunkIndex: 0,
        chunkCount: 1,
      });
      if (collected.length === before && before > 0) break;
    } catch (error) {
      lastError = error;
      failedBatch = error instanceof Error && /timeout|timed out/i.test(error.message) ? 'timeout' : 'error';
      break;
    }
  }

  // Optional reviewer second pass (max 1 round): flag recall-only,
  // implausible-distractor or unsupported questions and regenerate only
  // those. Any failure keeps the original set.
  if (
    input.reviewPass &&
    collected.length > 0 &&
    (deps.now ?? Date.now)() - startedAt <= deadlineMs
  ) {
    try {
      const reviewQuestions: QuizReviewQuestion[] = collected.map((q) => ({
        question: q.questionText,
        options: q.options,
        correctAnswer: q.correctAnswer,
        explanation: q.explanation,
        difficulty: q.difficulty,
        questionType: q.questionType,
      }));
      const reviewPrompt = buildQuizReviewPrompt({
        materialText: sampleSourceText(fullText, 16_000),
        questions: reviewQuestions,
      });
      const review = await (deps.reviewBatch ?? defaultReviewBatch)({
        prompt: reviewPrompt,
        questions: reviewQuestions,
      });
      if (review.model) modelsUsed.add(review.model);
      const flaggedIndexes = [
        ...new Set(
          review.output.flagged
            .map((entry) => entry.index - 1)
            .filter((index) => index >= 0 && index < collected.length)
        ),
      ].sort((a, b) => a - b);

      console.info('[quiz-generation] review pass', {
        total: collected.length,
        flagged: flaggedIndexes,
        model: review.model ?? null,
      });

      if (flaggedIndexes.length) {
        const originals = [...collected];
        const kept = collected.filter((_, i) => !flaggedIndexes.includes(i));
        const replacementCount = Math.min(flaggedIndexes.length, QUIZ_BATCH_SIZE);
        const regenPrompt = buildQuizPrompt({
          materialText: sampleSourceText(fullText, 16_000),
          count: replacementCount,
          difficultyMix: difficultyMixFor(replacementCount, baseDifficulty),
          types: promptTypes,
          existingQuestions: originals.map((q) => q.questionText),
          outputLanguage: input.language,
          title: input.title,
          subject: input.subject,
          customInstructions: input.customInstructions,
          chunkIndex: 0,
          chunkCount: 1,
        });
        const regen = await generateBatch({
          prompt: regenPrompt,
          count: replacementCount,
          chunkIndex: 0,
          chunkCount: 1,
        });
        if (regen.model) modelsUsed.add(regen.model);
        const replacements: InternalQuizQuestion[] = [];
        for (const raw of regen.output.questions ?? []) {
          const question = transformModelQuestion(raw, fullText, rng);
          if (question) replacements.push(question);
          else droppedCount += 1;
        }
        const merged = dedupeQuestions([...kept, ...replacements]);
        duplicateCount += Math.max(0, replacements.length - (merged.kept.length - kept.length));
        const freshReplacements = merged.kept.slice(kept.length);
        const rebuilt = [...originals];
        flaggedIndexes.forEach((slot, k) => {
          if (k < freshReplacements.length) rebuilt[slot] = freshReplacements[k];
        });
        collected.length = 0;
        collected.push(...rebuilt);
      }
    } catch (error) {
      console.error('[quiz-generation] review pass failed, keeping originals', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const latencyMs = (deps.now ?? Date.now)() - startedAt;

  if (collected.length === 0) {
    const message = lastError instanceof Error ? lastError.message : '';
    if (/could not read enough text/i.test(message)) {
      throw new QuizGenerationError('INSUFFICIENT_MATERIAL', message);
    }
    if (failedBatch === 'timeout' || /timeout|timed out/i.test(message)) {
      throw new QuizGenerationError(
        'AI_TIMEOUT',
        'The AI service timed out while generating questions. Please try again.'
      );
    }
    throw new QuizGenerationError(
      'AI_INVALID_OUTPUT',
      "The AI couldn't generate usable questions from this material. Please try again or add more content."
    );
  }

  const warningParts: string[] = [];
  if (targetCount < requestedCount) {
    warningParts.push(`Material supports ~${targetCount} questions, so ${targetCount} were generated.`);
  }
  if (collected.length < targetCount) {
    warningParts.push(
      failedBatch === 'timeout'
        ? `Generation took too long and stopped at ${collected.length} of ${targetCount} questions.`
        : `Generated ${collected.length} of ${targetCount} questions supported by this material.`
    );
  }

  return {
    questions: collected,
    requestedCount,
    targetCount,
    returnedCount: collected.length,
    droppedCount,
    duplicateCount,
    warning: warningParts.length ? warningParts.join(' ') : null,
    modelsUsed: [...modelsUsed],
    latencyMs,
  };
}
