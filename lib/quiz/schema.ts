import { z } from 'zod';

export const QUIZ_GENERATION_FAILURE_MESSAGE =
  "The AI couldn't generate questions from this material, try again or add more content.";

export function parseRequestedQuestionCount(value: unknown, fallback = 5): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('Question count must be a positive integer.');
  }
  return value;
}

export const MIN_QUESTION_COUNT = 3;
export const MAX_QUESTION_COUNT = 50;
export const DEFAULT_QUESTION_COUNT = 10;

/**
 * Server source of truth for quiz counts (study-materials generation):
 * never trusts the client value — non-numeric input falls back to the
 * default, fractional input is floored, everything is clamped to
 * [MIN_QUESTION_COUNT, MAX_QUESTION_COUNT]. Never throws.
 */
export function clampRequestedQuestionCount(value: unknown): number {
  if (value === null || value === undefined) return DEFAULT_QUESTION_COUNT;
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(numeric)) return DEFAULT_QUESTION_COUNT;
  const floored = Math.floor(numeric);
  return Math.min(MAX_QUESTION_COUNT, Math.max(MIN_QUESTION_COUNT, floored));
}

// ---------------------------------------------------------------------------
// Model output shape for quiz generation (see lib/study/quiz-prompt.ts).
// The prompt asks the model for this exact shape; per-item validation and
// transformation into the internal question shape happen in
// lib/study/quiz-generation.ts. `correct_index` is verified server-side and
// options are shuffled after validation — the model's placement of the
// correct answer is never trusted.
// ---------------------------------------------------------------------------

export const modelQuizQuestionSchema = z.object({
  type: z.enum(['multiple_choice', 'true_false', 'fill_blank']),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  cognitive_level: z.enum(['understand', 'apply', 'analyze', 'evaluate']),
  topic: z.string().trim().max(80).optional().default(''),
  question: z.string().trim().min(8).max(600),
  options: z.array(z.string().trim().min(1).max(300)).min(1).max(4),
  correct_index: z.number().int().min(0),
  // Must justify the correct answer AND rebut the tempting distractor —
  // a stub of a few characters cannot do both.
  explanation: z.string().trim().min(10).max(600),
  source_quote: z.string().trim().min(20).max(400),
});

/** Reviewer second-pass output (see buildQuizReviewPrompt). Indices are 1-based. */
export const reviewOutputSchema = z.object({
  flagged: z
    .array(
      z.object({
        index: z.number().int().min(1),
        reason: z.string().trim().min(1).max(300),
      })
    )
    .max(50),
});

export type ReviewOutput = z.infer<typeof reviewOutputSchema>;

export const modelQuizOutputSchema = z.object({
  questions: z.array(modelQuizQuestionSchema).min(1).max(MAX_QUESTION_COUNT),
  warning: z.string().nullable().optional(),
});

export type ModelQuizQuestion = z.infer<typeof modelQuizQuestionSchema>;
export type ModelQuizOutput = z.infer<typeof modelQuizOutputSchema>;

/** JSON-schema form of the model output, for providers with structured output. */
export function buildQuizModelResponseSchema(
  questionCount: number,
  exactQuestionCount = false
): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        minItems: exactQuestionCount ? questionCount : 1,
        maxItems: questionCount,
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['multiple_choice', 'true_false', 'fill_blank'] },
            difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
            cognitive_level: { type: 'string', enum: ['understand', 'apply', 'analyze', 'evaluate'] },
            topic: { type: 'string' },
            question: { type: 'string', minLength: 8 },
            options: {
              type: 'array',
              minItems: 1,
              maxItems: 4,
              items: { type: 'string', minLength: 1 },
            },
            correct_index: { type: 'integer', minimum: 0 },
            explanation: { type: 'string', minLength: 1 },
            source_quote: { type: 'string', minLength: 20 },
          },
          required: [
            'type',
            'difficulty',
            'cognitive_level',
            'question',
            'options',
            'correct_index',
            'explanation',
            'source_quote',
          ],
          additionalProperties: false,
        },
      },
      warning: { type: ['string', 'null'] },
    },
    required: ['questions', 'warning'],
    additionalProperties: false,
  };
}

export const questionSchema = z.object({
  questionText: z.string().min(1),
  questionType: z.enum(['multiple_choice', 'true_false', 'short_answer']),
  options: z.array(z.string().min(1)),
  correctAnswer: z.string().min(1),
  explanation: z.string().min(1),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  sourceReference: z.string().min(20),
}).superRefine((question, context) => {
  const options = question.options.map((option) => option.trim().toLocaleLowerCase());
  if (question.questionType === 'multiple_choice') {
    if (options.length !== 4 || new Set(options).size !== 4) {
      context.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Multiple-choice questions need four distinct options.',
      });
    }
    if (!options.includes(question.correctAnswer.trim().toLocaleLowerCase())) {
      context.addIssue({
        code: 'custom',
        path: ['correctAnswer'],
        message: 'The correct answer must match one of the options.',
      });
    }
  }
  if (question.questionType === 'true_false') {
    if (options.length !== 2 || options[0] !== 'true' || options[1] !== 'false') {
      context.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'True/false questions must use ["True","False"].',
      });
    }
    if (!['true', 'false'].includes(question.correctAnswer.trim().toLocaleLowerCase())) {
      context.addIssue({
        code: 'custom',
        path: ['correctAnswer'],
        message: 'The correct answer must be True or False.',
      });
    }
  }
  if (question.questionType === 'short_answer' && options.length) {
    context.addIssue({
      code: 'custom',
      path: ['options'],
      message: 'Short-answer questions must not include options.',
    });
  }
});

export const generatedQuizSchema = z.object({
  title: z.string().min(1),
  subject: z.string().nullable().optional(),
  questions: z.array(questionSchema).min(1),
});

export function buildQuizResponseSchema(
  questionCount: number,
  exactQuestionCount = false
): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1 },
      subject: { type: ['string', 'null'] },
      questions: {
        type: 'array',
        minItems: exactQuestionCount ? questionCount : 1,
        maxItems: questionCount,
        items: {
          type: 'object',
          properties: {
            questionText: { type: 'string', minLength: 1 },
            questionType: {
              type: 'string',
              enum: ['multiple_choice', 'true_false', 'short_answer'],
            },
            options: {
              type: 'array',
              items: { type: 'string', minLength: 1 },
            },
            correctAnswer: { type: 'string', minLength: 1 },
            explanation: { type: 'string', minLength: 1 },
            difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
            sourceReference: { type: 'string', minLength: 20 },
          },
          required: [
            'questionText',
            'questionType',
            'options',
            'correctAnswer',
            'explanation',
            'difficulty',
            'sourceReference',
          ],
          additionalProperties: false,
        },
      },
    },
    required: ['title', 'subject', 'questions'],
    additionalProperties: false,
  };
}

export type GeneratedQuiz = z.infer<typeof generatedQuizSchema>;
export type GeneratedQuestion = z.infer<typeof questionSchema>;
