import { GoogleGenerativeAI, type ResponseSchema } from '@google/generative-ai';
import type { AIProviderRequestOptions, AIProviderResponse } from './provider';

type GeminiSchema = Omit<ResponseSchema, 'items' | 'properties'> & {
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  items?: GeminiSchema;
  properties?: Record<string, GeminiSchema>;
};

function toGeminiSchema(value: Record<string, unknown>): GeminiSchema {
  const rawType = value.type;
  const nullable = Array.isArray(rawType) && rawType.includes('null');
  const type = Array.isArray(rawType) ? rawType.find((item) => item !== 'null') : rawType;
  const schema: GeminiSchema = {};

  if (typeof type === 'string') schema.type = type as ResponseSchema['type'];
  if (nullable || value.nullable === true) schema.nullable = true;
  if (typeof value.minItems === 'number') schema.minItems = value.minItems;
  if (typeof value.maxItems === 'number') schema.maxItems = value.maxItems;
  if (typeof value.minLength === 'number') schema.minLength = value.minLength;
  if (Array.isArray(value.enum)) schema.enum = value.enum.filter((item): item is string => typeof item === 'string');
  if (Array.isArray(value.required)) {
    schema.required = value.required.filter((item): item is string => typeof item === 'string');
  }
  if (value.items && typeof value.items === 'object' && !Array.isArray(value.items)) {
    schema.items = toGeminiSchema(value.items as Record<string, unknown>);
  }
  if (value.properties && typeof value.properties === 'object' && !Array.isArray(value.properties)) {
    schema.properties = Object.fromEntries(
      Object.entries(value.properties).map(([key, child]) => [
        key,
        toGeminiSchema(child as Record<string, unknown>),
      ])
    );
  }

  return schema;
}

export class GeminiProvider {
  name = 'gemini';
  private client: GoogleGenerativeAI;
  private model: string;
  private fallbackModel: string;

  constructor() {
    this.client = new GoogleGenerativeAI(process.env.GEMINI_API_KEY ?? '');
    // gemini-3.8-flash is currently returning 503 under high demand.
    // 3.6-flash is stable, with 3.5-flash-lite as a lighter fallback.
    const configuredModel =
      process.env.AI_PROVIDER === 'gemini' ? process.env.AI_MODEL : undefined;
    this.model = process.env.GEMINI_MODEL ?? configuredModel ?? 'gemini-3.6-flash';
    this.fallbackModel = process.env.AI_MODEL_FALLBACK ?? 'gemini-3.5-flash-lite';
  }

  private async once(
    model: string,
    prompt: string,
    options?: AIProviderRequestOptions
  ): Promise<AIProviderResponse> {
    const generationConfig = {
      ...(options?.temperature === undefined ? {} : { temperature: options.temperature }),
      ...(options?.maxOutputTokens === undefined ? {} : { maxOutputTokens: options.maxOutputTokens }),
      ...(options?.responseSchema
        ? {
            responseMimeType: 'application/json',
            responseSchema: toGeminiSchema(options.responseSchema) as ResponseSchema,
          }
        : {}),
    };
    const generativeModel = this.client.getGenerativeModel({ model, generationConfig });
    const result = await generativeModel.generateContent(prompt, { signal: options?.signal });
    const finishReason = result.response.candidates?.[0]?.finishReason ?? null;
    try {
      return { text: result.response.text(), finishReason: String(finishReason ?? '') || null };
    } catch (error) {
      if (finishReason) return { text: '', finishReason: String(finishReason) };
      throw error;
    }
  }

  private isRetriable(error: unknown): boolean {
    const message = String((error as { message?: unknown })?.message ?? error);
    return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED/i.test(message);
  }

  private async sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async generate(prompt: string, options?: AIProviderRequestOptions): Promise<AIProviderResponse> {
    const models = [this.model, this.fallbackModel].filter(Boolean);
    let lastError: unknown;

    for (const model of models) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (options?.signal?.aborted) throw new Error('AI request was aborted.');
        try {
          return await this.once(model, prompt, options);
        } catch (error) {
          lastError = error;
          if (options?.signal?.aborted || !this.isRetriable(error) || attempt === 2) break;
          await this.sleep(500 * 2 ** attempt);
        }
      }
    }

    throw lastError;
  }
}
