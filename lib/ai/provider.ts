export interface AIProvider {
  name: string;
  model: string;
  generate(prompt: string, options?: AIProviderRequestOptions): Promise<AIProviderResponse>;
}

export interface AIProviderRequestOptions {
  signal?: AbortSignal;
  temperature?: number;
  maxOutputTokens?: number;
  responseSchema?: Record<string, unknown>;
}

export interface AIProviderResponse {
  text: string;
  finishReason?: string | null;
}

export type ProviderName =
  | 'gemini'
  | 'openai'
  | 'openai-compatible'
  | 'cloudflare'
  | 'groq'
  | 'openrouter';

export function hasProviderCredentials(provider: ProviderName): boolean {
  switch (provider) {
    case 'gemini':
      return Boolean(process.env.GEMINI_API_KEY);
    case 'openai':
    case 'openai-compatible':
      return Boolean(process.env.OPENAI_API_KEY);
    case 'groq':
      return Boolean(process.env.GROQ_API_KEY && process.env.GROQ_MODEL);
    case 'openrouter':
      return Boolean(process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_MODEL);
    case 'cloudflare':
      return Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN);
  }
}

function createProvider(name: ProviderName): AIProvider {
  switch (name) {
    case 'gemini':
      return new (require('./gemini').GeminiProvider)();
    case 'openai':
    case 'openai-compatible':
    case 'groq':
    case 'openrouter':
      return new (require('./openai').OpenAIProvider)(name);
    case 'cloudflare':
      return new (require('./cloudflare').CloudflareProvider)();
    default:
      throw new Error(`Unknown AI provider: ${name}`);
  }
}

export function getProvider(providerName?: ProviderName): AIProvider {
  const name = providerName ?? (process.env.AI_PROVIDER ?? 'gemini') as ProviderName;
  return createProvider(name);
}

export function getProviderNames(): ProviderName[] {
  const providersStr = process.env.AI_PROVIDERS;
  if (providersStr) {
    return providersStr
      .split(',')
      .map((p) => p.trim() as ProviderName)
      .filter((p): p is ProviderName =>
        ['gemini', 'openai', 'openai-compatible', 'cloudflare', 'groq', 'openrouter'].includes(p)
      );
  }
  const name = (process.env.AI_PROVIDER ?? 'gemini') as ProviderName;
  return [name];
}
