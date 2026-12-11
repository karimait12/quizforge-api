import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateStructuredWithFallback } from './fallback.ts';
import type { AIProvider } from './provider.ts';

const emptyQuestionsError = () =>
  new z.ZodError([
    {
      code: 'too_small',
      minimum: 1,
      type: 'array',
      inclusive: true,
      exact: false,
      path: ['questions'],
      message: 'Array must contain at least 1 element(s)',
    },
  ]);

test('empty quiz output retries strictly, then proceeds to the next provider', async () => {
  const primaryCalls: { prompt: string; options?: Parameters<AIProvider['generate']>[1] }[] = [];
  const fallbackCalls: string[] = [];
  const validationLogs: Record<string, unknown>[] = [];
  const rawEmptyResponse = JSON.stringify({ questions: [], detail: 'x'.repeat(600) });
  const providers: AIProvider[] = [
    {
      name: 'gemini',
      model: 'test-primary',
      async generate(prompt, options) {
        primaryCalls.push({ prompt, options });
        return { text: rawEmptyResponse, finishReason: 'STOP' };
      },
    },
    {
      name: 'groq',
      model: 'test-fallback',
      async generate(prompt) {
        fallbackCalls.push(prompt);
        return { text: '{"questions":["supported"]}', finishReason: 'stop' };
      },
    },
  ];

  const originalConsoleError = console.error;
  console.error = (message?: unknown, details?: unknown) => {
    if (message === 'AI response validation failed' && details && typeof details === 'object') {
      validationLogs.push(details as Record<string, unknown>);
    }
  };
  let result:
    | {
        validated: { questions: string[] };
        provider: string;
        model: string;
        fallbackPath: string;
      }
    | undefined;
  try {
    result = await generateStructuredWithFallback(
      {
        prompt: 'Generate source-grounded quiz questions.',
        strictRetryPrompt:
          'Generate source-grounded quiz questions.\nYou MUST return exactly 3 questions. Never return an empty array.',
        requestedCount: 3,
        sourceTextLength: 400,
        responseSchema: { properties: { questions: { minItems: 1 } } },
        retryResponseSchema: { properties: { questions: { minItems: 3 } } },
        parse(response) {
          const parsed = JSON.parse(response) as { questions: string[] };
          if (!parsed.questions.length) throw emptyQuestionsError();
          return parsed;
        },
      },
      { providers }
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.ok(result);
  assert.equal(result.provider, 'groq');
  assert.equal(primaryCalls.length, 2);
  assert.match(primaryCalls[1].prompt, /exactly 3 questions\. Never return an empty array/);
  assert.equal(primaryCalls[1].options?.temperature, 0.4);
  assert.deepEqual(primaryCalls[1].options?.responseSchema, { properties: { questions: { minItems: 3 } } });
  assert.equal(fallbackCalls.length, 1);
  assert.equal(validationLogs.length, 2);
  assert.equal(validationLogs[0].sourceTextLength, 400);
  assert.equal(validationLogs[0].requestedCount, 3);
  assert.equal(validationLogs[0].finishReason, 'STOP');
  assert.equal(validationLogs[0].rawResponse, rawEmptyResponse.slice(0, 500));
});

test('MAX_TOKENS retries once with low temperature', async () => {
  const retryOptions: (Parameters<AIProvider['generate']>[1] | undefined)[] = [];
  let tokenLimitedCalls = 0;
  const providers: AIProvider[] = [
    {
      name: 'gemini',
      model: 'test-primary',
      async generate(_prompt, options) {
        tokenLimitedCalls += 1;
        if (tokenLimitedCalls === 1) return { text: '{"partial":', finishReason: 'MAX_TOKENS' };
        retryOptions.push(options);
        return { text: '{"ok":true}', finishReason: 'STOP' };
      },
    },
  ];

  const result = await generateStructuredWithFallback(
    {
      prompt: 'Generate JSON.',
      strictRetryPrompt: 'Return complete JSON.',
      parse: (response) => JSON.parse(response) as { ok: boolean },
    },
    { providers }
  );

  assert.equal(tokenLimitedCalls, 2);
  assert.equal(retryOptions[0]?.temperature, 0.4);
  assert.equal(result.provider, 'gemini');
});

test('SAFETY response skips the provider and continues to the next configured provider', async () => {
  let safetyCalls = 0;
  const providers: AIProvider[] = [
    {
      name: 'groq',
      model: 'test-safety',
      async generate() {
        safetyCalls += 1;
        return { text: '', finishReason: 'SAFETY' };
      },
    },
    {
      name: 'openrouter',
      model: 'test-fallback',
      async generate() {
        return { text: '{"ok":true}', finishReason: 'stop' };
      },
    },
  ];

  const result = await generateStructuredWithFallback(
    {
      prompt: 'Generate JSON.',
      parse: (response) => JSON.parse(response) as { ok: boolean },
    },
    { providers }
  );

  assert.equal(safetyCalls, 1);
  assert.equal(result.provider, 'openrouter');
});

test('provider-specific timeout overrides the configured default', async () => {
  let observedSignal: AbortSignal | undefined;
  const provider: AIProvider = {
    name: 'gemini',
    model: 'test-timeout',
    async generate(_prompt, options) {
      observedSignal = options?.signal;
      return new Promise(() => undefined);
    },
  };

  await assert.rejects(
    generateStructuredWithFallback(
      {
        prompt: 'Generate JSON.',
        parse: (response) => JSON.parse(response) as { ok: boolean },
        maxDurationMs: 100,
        providerTimeoutMs: 5,
      },
      { providers: [provider] }
    ),
    /Timeout after 5ms/
  );
  assert.equal(observedSignal?.aborted, true);
});
