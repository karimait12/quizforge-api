import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMaterialGenerationError, MAX_SOURCE_TEXT_LENGTH } from './material-errors';
import { INSUFFICIENT_SOURCE_TEXT_MESSAGE } from './source-validation';
import { QUIZ_GENERATION_FAILURE_MESSAGE } from '../quiz/schema';
import { QuizGenerationError } from './quiz-generation';

test('timeouts map to 504 ai_timeout and stay retryable', () => {
  for (const message of [
    'AI generation timed out after 80000ms',
    'Timeout after 30000ms',
    'All AI providers failed. gemini(timeout): Timeout after 30000ms',
    'The operation was aborted',
  ]) {
    const failure = classifyMaterialGenerationError(new Error(message));
    assert.equal(failure.code, 'ai_timeout', message);
    assert.equal(failure.status, 504, message);
    assert.equal(failure.retryable, true, message);
  }
});

test('AI validation/grounding failures map to 422 and remain retryable', () => {
  for (const message of [
    QUIZ_GENERATION_FAILURE_MESSAGE,
    'AI response failed validation for flashcards',
    'AI returned invalid JSON.',
    'The generated quiz contained incomplete or ungrounded questions. Please retry.',
    'The generated summary was not supported by the selected source.',
  ]) {
    const failure = classifyMaterialGenerationError(new Error(message));
    assert.equal(failure.code, 'ai_validation_failed', message);
    assert.equal(failure.status, 422, message);
    assert.equal(failure.retryable, true, message);
  }
});

test('coded quiz generation failures are retryable 422, not 502', () => {
  const failure = classifyMaterialGenerationError(
    new QuizGenerationError('AI_INVALID_OUTPUT', QUIZ_GENERATION_FAILURE_MESSAGE)
  );
  assert.equal(failure.code, 'ai_validation_failed');
  assert.equal(failure.status, 422);
  assert.equal(failure.retryable, true);
});

test('short source text is a non-retryable 422', () => {
  const failure = classifyMaterialGenerationError(new Error(INSUFFICIENT_SOURCE_TEXT_MESSAGE));
  assert.equal(failure.code, 'insufficient_content');
  assert.equal(failure.status, 422);
  assert.equal(failure.retryable, false);
});

test('rate limits and missing provider credentials map to 503', () => {
  const rateLimited = classifyMaterialGenerationError(new Error('429 rate limit exceeded'));
  assert.equal(rateLimited.code, 'ai_rate_limited');
  assert.equal(rateLimited.status, 503);
  assert.equal(rateLimited.retryable, true);

  const noCredentials = classifyMaterialGenerationError(
    new Error('No AI providers have valid credentials')
  );
  assert.equal(noCredentials.code, 'ai_unavailable');
  assert.equal(noCredentials.status, 503);
});

test('unknown failures fall back to a retryable 502 without leaking internals', () => {
  const failure = classifyMaterialGenerationError(new Error('kaboom secret stack detail'));
  assert.equal(failure.code, 'ai_unavailable');
  assert.equal(failure.status, 502);
  assert.equal(failure.retryable, true);
  assert.equal(failure.message.includes('kaboom'), false);
});

test('source cap is 400k characters', () => {
  assert.equal(MAX_SOURCE_TEXT_LENGTH, 400_000);
});
