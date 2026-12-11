import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INSUFFICIENT_SOURCE_TEXT_MESSAGE,
  MIN_SOURCE_TEXT_LENGTH,
  validateSourceText,
} from './source-validation.ts';

test('source validation rejects empty and short text before AI generation', () => {
  assert.throws(() => validateSourceText(''), new RegExp(INSUFFICIENT_SOURCE_TEXT_MESSAGE));
  assert.throws(() => validateSourceText('a'.repeat(MIN_SOURCE_TEXT_LENGTH - 1)), /Could not read enough text/);
});

test('source validation returns trimmed text at the minimum supported length', () => {
  const source = `  ${'a'.repeat(MIN_SOURCE_TEXT_LENGTH)}  `;
  assert.equal(validateSourceText(source), 'a'.repeat(MIN_SOURCE_TEXT_LENGTH));
});
