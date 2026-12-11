import OpenAI from 'openai';
import type { AIProviderRequestOptions, AIProviderResponse, ProviderName } from './provider';

export class OpenAIProvider {
  name: string;
  private client: OpenAI;
  private model: string;

  constructor(providerName: Extract<ProviderName, 'openai' | 'openai-compatible' | 'groq' | 'openrouter'> = 'openai') {
    this.name = providerName;
    const config = {
      openai: {
        apiKey: process.env.OPENAI_API_KEY,
        baseURL: process.env.OPENAI_BASE_URL,
        model:
          process.env.OPENAI_MODEL ??
          (process.env.AI_PROVIDER === 'openai' ? process.env.AI_MODEL : undefined) ??
          'gpt-4o-mini',
      },
      'openai-compatible': {
        apiKey: process.env.OPENAI_API_KEY,
        baseURL: process.env.OPENAI_BASE_URL,
        model:
          process.env.OPENAI_MODEL ??
          (process.env.AI_PROVIDER === 'openai-compatible' ? process.env.AI_MODEL : undefined) ??
          'gpt-4o-mini',
      },
      groq: {
        apiKey: process.env.GROQ_API_KEY,
        baseURL: 'https://api.groq.com/openai/v1',
        model: process.env.GROQ_MODEL ?? '',
      },
      openrouter: {
        apiKey: process.env.OPENROUTER_API_KEY,
        baseURL: 'https://openrouter.ai/api/v1',
        model: process.env.OPENROUTER_MODEL ?? '',
      },
    }[providerName];

    this.client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
    });
    this.model = config.model;
  }

  async generate(prompt: string, options?: AIProviderRequestOptions): Promise<AIProviderResponse> {
    const responseFormat = options?.responseSchema
      ? {
          type: 'json_schema' as const,
          json_schema: {
            name: 'quizforge_response',
            strict: true,
            schema: options.responseSchema,
          },
        }
      : { type: 'json_object' as const };
    const res = await this.client.chat.completions.create({
      model: this.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: options?.temperature ?? 0.4,
      ...(options?.maxOutputTokens === undefined ? {} : { max_tokens: options.maxOutputTokens }),
      response_format: responseFormat,
    }, { signal: options?.signal });
    return {
      text: res.choices[0]?.message?.content ?? '',
      finishReason: res.choices[0]?.finish_reason ?? null,
    };
  }
}
