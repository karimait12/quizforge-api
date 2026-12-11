import {
  getProvider,
  getProviderNames,
  hasProviderCredentials,
  type AIProvider,
  type AIProviderResponse,
  type ProviderName,
} from './provider.ts';
import { buildPrompt } from '../quiz/prompt.ts';
import { buildQuizResponseSchema, generatedQuizSchema } from '../quiz/schema.ts';
import { supportedItems } from '../study/grounding.ts';
import { z } from 'zod';

const KNOWN_PROVIDERS: ProviderName[] = [
  'gemini',
  'openai',
  'openai-compatible',
  'cloudflare',
  'groq',
  'openrouter',
];
const circuitBreakers = new Map<string, CircuitBreakerState>();

interface CircuitBreakerState {
  failures: number;
  skipUntil: number | null;
}

type ProviderErrorKind =
  | 'parse'
  | 'zod'
  | '429'
  | '5xx'
  | 'timeout'
  | 'network'
  | '401/403'
  | 'input_error'
  | 'other';

interface ProviderError {
  kind: ProviderErrorKind;
  message: string;
}

interface GenerateWithFallbackInput {
  userId: string;
  sourceType: 'pdf' | 'text';
  text: string;
  filePath?: string;
  fileBuffer?: Buffer;
  language: 'ar' | 'fr' | 'en';
  difficulty: 'easy' | 'medium' | 'hard';
  questionCount: number;
  questionTypes: string[];
  maxDurationMs?: number;
  maxOutputTokens?: number;
}

function getConfiguredProviders(): ProviderName[] {
  const configured = process.env.AI_PROVIDERS;
  if (!configured) return getProviderNames();

  const names = configured.split(',').map((name) => name.trim());
  for (const name of names) {
    if (!KNOWN_PROVIDERS.includes(name as ProviderName)) {
      throw new Error(
        `Unknown AI provider "${name}" in AI_PROVIDERS. Known: ${KNOWN_PROVIDERS.join(', ')}`
      );
    }
  }
  return names as ProviderName[];
}

function getBreakerKey(provider: ProviderName): string {
  return `cb:${provider}`;
}

function isProviderSkipped(provider: ProviderName): boolean {
  const state = circuitBreakers.get(getBreakerKey(provider));
  if (!state?.skipUntil) return false;
  if (state.skipUntil > Date.now()) return true;
  state.skipUntil = null;
  state.failures = 0;
  return false;
}

function recordFailure(provider: ProviderName): void {
  const key = getBreakerKey(provider);
  const state = circuitBreakers.get(key) ?? { failures: 0, skipUntil: null };
  state.failures += 1;
  if (state.failures >= 3) state.skipUntil = Date.now() + 60_000;
  circuitBreakers.set(key, state);
}

function recordSuccess(provider: ProviderName): void {
  circuitBreakers.set(getBreakerKey(provider), { failures: 0, skipUntil: null });
}

function withTimeoutPromise<T>(
  request: (signal: AbortSignal) => Promise<T>,
  ms: number
): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout>;
  return Promise.race([
    Promise.resolve().then(() => request(controller.signal)),
    new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(new Error(`Timeout after ${ms}ms`));
      }, ms);
    }),
  ]).finally(() => clearTimeout(timeout));
}

function parseQuizResponse(response: string) {
  let text = response.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end > start) text = text.slice(start, end + 1);
    return generatedQuizSchema.parse(JSON.parse(text));
  } catch (error) {
    if (error instanceof z.ZodError) throw error;
    throw new Error(`AI returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function classifyError(error: unknown): ProviderError {
  const message = error instanceof Error ? error.message : String(error);
  const status = (error as { status?: number; statusCode?: number } | null)?.status ??
    (error as { statusCode?: number } | null)?.statusCode;

  if (
    message.includes('Could not read enough text') ||
    message.includes('Insufficient content') ||
    message.includes('No PDF content') ||
    message.includes('No AI providers have valid credentials') ||
    message.includes('Question count must be a positive integer')
  ) {
    return { kind: 'input_error', message };
  }
  if (error instanceof z.ZodError) return { kind: 'zod', message };
  if (message.includes('invalid JSON')) return { kind: 'parse', message };
  if (/source.{0,40}(?:reference|ground|support)/i.test(message)) return { kind: 'zod', message };
  if (status === 401 || status === 403 || /\b(401|403)\b/.test(message)) {
    return { kind: '401/403', message };
  }
  if (status === 429 || /\b429\b/.test(message)) return { kind: '429', message };
  if ((status !== undefined && status >= 500) || /\b5\d{2}\b|5xx/i.test(message)) {
    return { kind: '5xx', message };
  }
  if (/timeout/i.test(message)) return { kind: 'timeout', message };
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EAI_|network/i.test(message)) {
    return { kind: 'network', message };
  }
  return { kind: 'other', message };
}

export async function generateStructuredWithFallback<T>(input: {
  prompt: string;
  parse: (response: string) => T;
  maxDurationMs?: number;
  providerTimeoutMs?: number;
  maxOutputTokens?: number;
  responseSchema?: Record<string, unknown>;
  retryResponseSchema?: Record<string, unknown>;
  strictRetryPrompt?: string;
  sourceTextLength?: number;
  requestedCount?: number;
  validationFailureMessage?: string;
}, dependencies?: {
  providers?: AIProvider[];
}): Promise<{ validated: T; provider: string; model: string; fallbackPath: string }> {
  const startTime = Date.now();
  const maxDurationMs = input.maxDurationMs ?? 30_000;
  const configuredTimeoutMs = Number(
    input.providerTimeoutMs ?? process.env.AI_PROVIDER_TIMEOUT_MS ?? 25_000
  );
  const providerTimeoutMs =
    Number.isFinite(configuredTimeoutMs) && configuredTimeoutMs > 0 ? configuredTimeoutMs : 25_000;
  const providers = getConfiguredProviders();
  for (const name of providers) {
    if (!KNOWN_PROVIDERS.includes(name)) {
      throw new Error(`Unknown AI provider "${name}". Known: ${KNOWN_PROVIDERS.join(', ')}`);
    }
  }
  const usableProviders =
    dependencies?.providers ??
    providers
      .filter((provider) => {
        if (hasProviderCredentials(provider)) return true;
        console.warn(`Skipping AI provider "${provider}" because credentials or model configuration are missing`);
        return false;
      })
      .map((provider) => getProvider(provider));

  if (usableProviders.length === 0) {
    throw new Error('No AI providers have valid credentials');
  }

  const fallbackPath: string[] = [];
  const errors: string[] = [];
  let attemptedProvider = false;
  let validationFailed = false;

  for (const provider of usableProviders) {
    const providerName = provider.name as ProviderName;
    if (isProviderSkipped(providerName)) continue;

    attemptedProvider = true;
    let currentPrompt = input.prompt;
    let responseSchema = input.responseSchema;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remainingMs = maxDurationMs - (Date.now() - startTime);
      if (remainingMs <= 0) break;
      const timeoutMs = Math.min(providerTimeoutMs, remainingMs);
      let response: AIProviderResponse | undefined;
      try {
        response = await withTimeoutPromise(
          (signal) =>
            provider.generate(currentPrompt, {
              signal,
              temperature: attempt === 0 ? undefined : 0.4,
              maxOutputTokens: input.maxOutputTokens,
              responseSchema,
            }),
          timeoutMs
        );
        const finishReason = String(response.finishReason ?? '').toUpperCase();
        if (finishReason === 'SAFETY' || finishReason === 'RECITATION' || finishReason === 'CONTENT_FILTER') {
          const reason = finishReason.toLowerCase();
          console.warn('AI provider blocked quiz output', {
            provider: providerName,
            sourceTextLength: input.sourceTextLength ?? null,
            requestedCount: input.requestedCount ?? null,
            finishReason,
            rawResponse: response.text.slice(0, 500),
          });
          recordFailure(providerName);
          fallbackPath.push(`${providerName}(${reason})`);
          errors.push(`${providerName}(${reason})`);
          break;
        }
        if (finishReason === 'MAX_TOKENS' || finishReason === 'LENGTH' || finishReason === 'MAX_COMPLETION_TOKENS') {
          console.warn('AI provider reached its output token limit', {
            provider: providerName,
            sourceTextLength: input.sourceTextLength ?? null,
            requestedCount: input.requestedCount ?? null,
            finishReason,
            rawResponse: response.text.slice(0, 500),
          });
          if (attempt === 0 && Date.now() - startTime < maxDurationMs) {
            currentPrompt =
              input.strictRetryPrompt ??
              `${input.prompt}\n\nYour previous response was truncated. Return complete valid JSON and do not omit required items.`;
            responseSchema = input.retryResponseSchema ?? input.responseSchema;
            continue;
          }
          recordFailure(providerName);
          fallbackPath.push(`${providerName}(max_tokens)`);
          errors.push(`${providerName}(max_tokens)`);
          break;
        }

        const validated = input.parse(response.text);
        recordSuccess(providerName);
        fallbackPath.push(`${providerName}(ok)`);
        const path = fallbackPath.join(' -> ');
        console.info(`AI provider fallback path: ${path}`);
        return {
          validated,
          provider: providerName,
          model: provider.model,
          fallbackPath: fallbackPath.length > 1 ? path : '',
        };
      } catch (error) {
        const providerError = classifyError(error);
        const responseText = response?.text ?? '';
        const emptyQuestions =
          error instanceof z.ZodError &&
          error.issues.some(
            (issue) =>
              issue.code === 'too_small' &&
              issue.path.includes('questions') &&
              'minimum' in issue &&
              issue.minimum === 1
          );
        const isValidationFailure =
          providerError.kind === 'parse' ||
          providerError.kind === 'zod' ||
          error instanceof z.ZodError;

        if (isValidationFailure) {
          validationFailed = true;
          console.error('AI response validation failed', {
            provider: providerName,
            sourceTextLength: input.sourceTextLength ?? null,
            requestedCount: input.requestedCount ?? null,
            finishReason: response?.finishReason ?? null,
            rawResponse: responseText.slice(0, 500),
            validationError:
              error instanceof z.ZodError
                ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
                : error instanceof Error
                  ? error.message
                  : String(error),
          });
        }

        if (providerError.kind === 'input_error') throw error;

        if (
          isValidationFailure &&
          attempt === 0 &&
          Date.now() - startTime < maxDurationMs
        ) {
          currentPrompt =
            emptyQuestions && input.requestedCount
              ? input.strictRetryPrompt ??
                `${input.prompt}\n\nYou MUST return exactly ${input.requestedCount} questions. Never return an empty array.`
              : `${input.prompt}\n\nYour previous response failed parsing or validation. Correct it to match the requested JSON schema, use only source-supported content, and return valid JSON only.`;
          if (emptyQuestions) responseSchema = input.retryResponseSchema ?? input.responseSchema;
          continue;
        }

        recordFailure(providerName);
        const diagnostic = `${providerName}(${providerError.kind})`;
        fallbackPath.push(diagnostic);
        errors.push(`${diagnostic}: ${providerError.message}`);
        if (providerError.kind === '401/403') {
          console.error(`AI provider "${providerName}" authentication failed: ${providerError.message}`);
        }
        break;
      }
    }
  }

  if (!attemptedProvider) {
    throw new Error('No AI providers available: all configured providers are missing credentials or circuit-broken');
  }
  if (Date.now() - startTime >= maxDurationMs) {
    throw new Error(`AI generation timed out after ${maxDurationMs}ms`);
  }
  if (validationFailed && input.validationFailureMessage) {
    throw new Error(input.validationFailureMessage);
  }
  throw new Error(`All AI providers failed. ${errors.join('; ')}`);
}

export async function generateWithFallback(input: GenerateWithFallbackInput) {
  const prompt = buildPrompt({
    text: input.text,
    language: input.language,
    difficulty: input.difficulty,
    questionCount: input.questionCount,
    questionTypes: input.questionTypes,
  });
  const result = await generateStructuredWithFallback({
    prompt,
    maxDurationMs: input.maxDurationMs,
    maxOutputTokens: input.maxOutputTokens ?? Math.min(8192, Math.max(2048, input.questionCount * 500)),
    responseSchema: buildQuizResponseSchema(input.questionCount),
    retryResponseSchema: buildQuizResponseSchema(input.questionCount, true),
    strictRetryPrompt: `${prompt}\n\nYou MUST return exactly ${input.questionCount} questions. Never return an empty array. Every question must be supported by the source excerpts.`,
    sourceTextLength: input.text.trim().length,
    requestedCount: input.questionCount,
    validationFailureMessage:
      "The AI couldn't generate questions from this material, try again or add more content.",
    parse(response) {
      const validated = parseQuizResponse(response);
      validated.questions = supportedItems(validated.questions, input.text);
      if (!validated.questions.length) {
        throw new Error('Quiz questions failed source support validation.');
      }
      return validated;
    },
  });
  return {
    ...result,
    fallbackPath: result.fallbackPath,
  };
}
