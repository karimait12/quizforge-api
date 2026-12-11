import { z } from 'zod';

/** Whisper API file limit is 25 MB; stay below it with margin. */
export const MAX_AUDIO_BYTES = 18 * 1024 * 1024;
/** Base64 expands by ~4/3; cap the encoded string itself so oversized
 *  payloads are rejected before decoding into memory. */
export const MAX_AUDIO_BASE64_CHARS = Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 4;

export const transcribeRequestSchema = z.object({
  audioBase64: z
    .string()
    .min(1)
    .max(MAX_AUDIO_BASE64_CHARS)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'audioBase64 must be valid base64'),
  mimeType: z
    .enum(['audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg'])
    .default('audio/mp4'),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine((name) => !name.includes('/') && !name.includes('\\'), 'fileName must not contain paths')
    .default('audio.m4a'),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z]{2})?$/, 'language must be a BCP-47-ish code like "en" or "pt-BR"')
    .optional(),
});

export type TranscribeRequest = z.infer<typeof transcribeRequestSchema>;

/** Exact decoded-size guard (base64 length is only an approximation). */
export function exceedsAudioSizeCap(buffer: Buffer): boolean {
  return buffer.length === 0 || buffer.length > MAX_AUDIO_BYTES;
}
