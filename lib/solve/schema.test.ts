import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSolvePrompt, parseSolveResponse, solveResultSchema } from './schema.ts';

test('parses a structured step-by-step solution', () => {
  const result = parseSolveResponse(
    JSON.stringify({
      steps: [{ title: 'Rearrange', explanation: 'Subtract 2 from both sides.', formula: 'x = 8 - 2' }],
      concepts: ['Inverse operations'],
      finalAnswer: 'x = 6',
    })
  );
  assert.equal(result.steps.length, 1);
  assert.equal(result.finalAnswer, 'x = 6');
});

test('rejects solutions without steps or a final answer', () => {
  assert.equal(solveResultSchema.safeParse({ steps: [], concepts: [], finalAnswer: '' }).success, false);
});

test('includes simpler-language guidance when requested', () => {
  assert.match(buildSolvePrompt('2x = 8', true), /very simple language/);
});
