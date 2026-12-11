import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQuizResponseSchema,
  generatedQuizSchema,
  parseRequestedQuestionCount,
} from './schema.ts';

const validQuestion = {
  questionText: 'Which molecule stores cellular energy?',
  questionType: 'multiple_choice',
  options: ['ATP', 'DNA', 'RNA', 'Glucose'],
  correctAnswer: 'ATP',
  explanation: "The source identifies ATP as the cell's energy carrier.",
  difficulty: 'easy',
  sourceReference: 'ATP carries energy for cellular processes.',
};

test('quiz schema accepts grounded questions with a valid answer option', () => {
  assert.equal(
    generatedQuizSchema.safeParse({
      title: 'Cellular energy',
      questions: [validQuestion],
    }).success,
    true
  );
});

test('quiz schema rejects unsupported answer structures and empty generations', () => {
  assert.equal(
    generatedQuizSchema.safeParse({
      title: 'Cellular energy',
      questions: [{ ...validQuestion, correctAnswer: 'NADH' }],
    }).success,
    false
  );
  assert.equal(
    generatedQuizSchema.safeParse({
      title: 'Cellular energy',
      questions: [{ ...validQuestion, sourceReference: 'ATP' }],
    }).success,
    false
  );
  assert.equal(
    generatedQuizSchema.safeParse({ title: 'Cellular energy', questions: [] }).success,
    false
  );
});

test('quiz response output schema requires at least one question and caps the requested count', () => {
  const schema = buildQuizResponseSchema(5);
  const questions = (schema.properties as Record<string, { minItems?: number; maxItems?: number }>).questions;
  assert.equal(questions.minItems, 1);
  assert.equal(questions.maxItems, 5);
  assert.equal(buildQuizResponseSchema(5, true).properties && (
    (buildQuizResponseSchema(5, true).properties as Record<string, { minItems?: number }>).questions.minItems
  ), 5);
});

test('question count defaults to five and rejects non-positive or fractional input', () => {
  assert.equal(parseRequestedQuestionCount(undefined), 5);
  assert.equal(parseRequestedQuestionCount(3), 3);
  assert.throws(() => parseRequestedQuestionCount(0), /positive integer/);
  assert.throws(() => parseRequestedQuestionCount(2.5), /positive integer/);
});
