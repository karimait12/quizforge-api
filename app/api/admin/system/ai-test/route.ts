import { NextResponse } from 'next/server';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import {
  getProvider,
  getProviderNames,
  hasProviderCredentials,
  type ProviderName,
} from '@/lib/ai/provider';

export const runtime = 'nodejs';
export const maxDuration = 20;

const PROVIDER_TEST_TIMEOUT_MS = 12_000;
const testPrompt = 'Reply with the single word OK.';

type ProviderTestResult = {
  provider: ProviderName;
  model: string | null;
  status: 'healthy' | 'failed' | 'skipped';
  latencyMs: number | null;
  detail: string;
};

function getSafeErrorDetails(error: unknown) {
  const providerError = error as
    | { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown }
    | null;
  const statusValue = providerError?.status ?? providerError?.statusCode;
  const status = typeof statusValue === 'number' ? statusValue : null;
  const code =
    typeof providerError?.code === 'string' &&
    /^[a-zA-Z0-9_.-]{1,80}$/.test(providerError.code)
      ? providerError.code
      : null;
  const rawMessage =
    error instanceof Error ? error.message : 'Provider request failed.';
  let message = rawMessage
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\bAIza[\w-]{20,}\b/g, '[REDACTED]')
    .replace(/\bsk-[\w-]{16,}\b/g, '[REDACTED]');
  for (const secret of [
    process.env.GEMINI_API_KEY,
    process.env.CLOUDFLARE_API_TOKEN,
  ]) {
    if (secret) message = message.split(secret).join('[REDACTED]');
  }
  message = message.slice(0, 240);

  return { status, code, message };
}

async function testProvider(providerName: ProviderName): Promise<ProviderTestResult> {
  if (!hasProviderCredentials(providerName)) {
    return {
      provider: providerName,
      model: null,
      status: 'skipped',
      latencyMs: null,
      detail: 'Provider credentials or model configuration are missing.',
    };
  }

  const controller = new AbortController();
  const startedAt = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let model: string | null = null;

  try {
    const provider = getProvider(providerName);
    model = provider.model;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(new Error('Provider smoke test timed out.'));
      }, PROVIDER_TEST_TIMEOUT_MS);
    });
    const response = await Promise.race([
      provider.generate(testPrompt, {
        signal: controller.signal,
        temperature: 0,
        maxOutputTokens: 128,
      }),
      timeoutPromise,
    ]);
    if (!response.text.trim()) {
      throw new Error('Provider returned an empty response.');
    }
    const finishReason = String(response.finishReason ?? '').toLowerCase();
    if (['safety', 'recitation', 'content_filter', 'length', 'max_tokens'].includes(finishReason)) {
      throw new Error(`Provider response ended with ${finishReason}.`);
    }

    return {
      provider: providerName,
      model: provider.model,
      status: 'healthy',
      latencyMs: Date.now() - startedAt,
      detail: `Provider returned output${finishReason ? ` (${finishReason})` : ''}.`,
    };
  } catch (error) {
    const timedOut =
      error instanceof Error && error.message === 'Provider smoke test timed out.';
    const details = getSafeErrorDetails(error);
    console.error('Admin AI provider smoke test failed', {
      provider: providerName,
      model,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      timedOut,
      ...details,
    });
    return {
      provider: providerName,
      model,
      status: 'failed',
      latencyMs: Date.now() - startedAt,
      detail: timedOut
        ? `Provider did not respond within ${PROVIDER_TEST_TIMEOUT_MS / 1000} seconds.`
        : details.status
          ? `HTTP ${details.status}${details.code ? ` (${details.code})` : ''}: ${details.message}`
          : details.message,
    };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function POST() {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, 'ai:write')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const configuredProviders = getProviderNames();
  const results = await Promise.all(configuredProviders.map(testProvider));

  return NextResponse.json({
    ok: results.length > 0 && results.every((result) => result.status === 'healthy'),
    results,
    checkedAt: new Date().toISOString(),
  });
}
