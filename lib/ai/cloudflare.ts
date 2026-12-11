import OpenAI from 'openai';
import type { AIProviderRequestOptions, AIProviderResponse } from './provider';

const CLOUDFLARE_API_ENDPOINT = 'https://api.cloudflare.com/client/v4/accounts';

export class CloudflareProvider {
  name = 'cloudflare';
  private client: OpenAI;
  private model: string;

  constructor() {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;
    if (!accountId || !apiToken) {
      throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must be set');
    }

    this.client = new OpenAI({
      baseURL: `${CLOUDFLARE_API_ENDPOINT}/${accountId}/ai/v1`,
      apiKey: apiToken,
      defaultHeaders: {
        'OpenAI-Container': 'true',
      },
    });

    this.model = process.env.CLOUDFLARE_MODEL ?? '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
  }

  async generate(prompt: string, options?: AIProviderRequestOptions): Promise<AIProviderResponse> {
    return this.callModel(prompt, options);
  }

  /**
   * Call the Cloudflare AI model.
   */
  private async callModel(prompt: string, options?: AIProviderRequestOptions): Promise<AIProviderResponse> {
    const res = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: 'user',
          // Workers AI models only loosely honor response_format and have been
          // returning empty/garbled `questions` values. The strict instruction
          // is what actually gets respected; keep it last so it wins.
          content: `${prompt}\n\nReturn ONLY a single valid JSON object, no markdown and no commentary. Every array field (including "questions") MUST be an array, never a string or empty object. Never return an empty array when items were requested.`,
        },
      ],
      temperature: options?.temperature ?? 0.4,
      ...(options?.maxOutputTokens === undefined ? {} : { max_tokens: options.maxOutputTokens }),
    }, { signal: options?.signal });

    const content = res.choices[0]?.message?.content ?? '';

    if (!content) {
      return {
        text: '',
        finishReason: res.choices[0]?.finish_reason ?? null,
      };
    }

    return {
      text: content,
      finishReason: res.choices[0]?.finish_reason ?? null,
    };
  }
}