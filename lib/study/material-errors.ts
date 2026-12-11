/**
 * Maps material-generation failures to stable API error codes/statuses.
 *
 * The mobile client uses these codes to show a specific message and to decide
 * whether "Retry" makes sense (timeouts / AI validation vs. bad input).
 */
import { QUIZ_GENERATION_FAILURE_MESSAGE } from '@/lib/quiz/schema';
import { INSUFFICIENT_SOURCE_TEXT_MESSAGE } from './source-validation';
import { QuizGenerationError } from './quiz-generation';

/** Hard cap for source text handed to an AI provider (characters). */
export const MAX_SOURCE_TEXT_LENGTH = 400_000;

export type MaterialErrorCode =
  | 'invalid_request'
  | 'not_found'
  | 'conflict'
  | 'usage_limit'
  | 'source_too_large'
  | 'insufficient_content'
  | 'ai_timeout'
  | 'ai_validation_failed'
  | 'ai_rate_limited'
  | 'ai_unavailable'
  | 'internal_error';

export type MaterialFailure = {
  code: MaterialErrorCode;
  message: string;
  status: number;
  retryable: boolean;
};

const TIMEOUT_PATTERN = /timed?\s*out|timeout|aborted|ETIMEDOUT|AbortError/i;
const RATE_LIMIT_PATTERN = /rate.?limit|too many requests|\b429\b/i;
const VALIDATION_PATTERN =
  /invalid json|failed validation|did not produce usable|didn't generate|incomplete or ungrounded|not supported by the selected source|failed source support/i;
const CREDENTIALS_PATTERN = /no ai providers? (?:have valid credentials|available)/i;

export function classifyMaterialGenerationError(error: unknown): MaterialFailure {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string' && error.trim()
        ? error
        : 'Could not generate this material.';

  if (error instanceof QuizGenerationError) {
    if (error.code === 'AI_TIMEOUT') {
      return {
        code: 'ai_timeout',
        message: 'The AI took too long to generate questions from this material. Please retry.',
        status: 504,
        retryable: true,
      };
    }
    if (error.code === 'INSUFFICIENT_MATERIAL') {
      return { code: 'insufficient_content', message, status: 422, retryable: false };
    }
    // Invalid model output is a validation failure (same as the non-coded
    // path below), not an upstream/gateway failure. Keep it retryable.
    return { code: 'ai_validation_failed', message, status: 422, retryable: true };
  }

  if (message.includes(INSUFFICIENT_SOURCE_TEXT_MESSAGE) || /could not read enough text/i.test(message)) {
    return {
      code: 'insufficient_content',
      message: INSUFFICIENT_SOURCE_TEXT_MESSAGE,
      status: 422,
      retryable: false,
    };
  }

  if (TIMEOUT_PATTERN.test(message)) {
    return {
      code: 'ai_timeout',
      message: 'The AI took too long to generate this material. Please retry in a moment.',
      status: 504,
      retryable: true,
    };
  }

  if (RATE_LIMIT_PATTERN.test(message)) {
    return {
      code: 'ai_rate_limited',
      message: 'The AI service is busy right now. Please retry in a moment.',
      status: 503,
      retryable: true,
    };
  }

  if (
    message.includes(QUIZ_GENERATION_FAILURE_MESSAGE) ||
    VALIDATION_PATTERN.test(message) ||
    /^AI response failed validation/i.test(message)
  ) {
    return {
      code: 'ai_validation_failed',
      message:
        "The AI couldn't produce usable material from this source. Retry, or add more content and try again.",
      status: 422,
      retryable: true,
    };
  }

  if (CREDENTIALS_PATTERN.test(message)) {
    return {
      code: 'ai_unavailable',
      message: 'AI generation is temporarily unavailable. Please try again later.',
      status: 503,
      retryable: true,
    };
  }

  return {
    code: 'ai_unavailable',
    message: 'Could not generate this material right now. Please retry.',
    status: 502,
    retryable: true,
  };
}
