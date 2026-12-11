import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_AUDIO_BASE64_CHARS,
  MAX_AUDIO_BYTES,
  exceedsAudioSizeCap,
  transcribeRequestSchema,
} from './schema.ts';

const tinyAudio = Buffer.from('fake-audio-bytes').toString('base64');

test('accepts a small valid transcription request with defaults', () => {
  const parsed = transcribeRequestSchema.parse({ audioBase64: tinyAudio });
  assert.equal(parsed.mimeType, 'audio/mp4');
  assert.equal(parsed.fileName, 'audio.m4a');
  assert.equal(parsed.language, undefined);
});

test('rejects base64 payloads over the encoded size cap', () => {
  const oversized = 'A'.repeat(MAX_AUDIO_BASE64_CHARS + 4);
  const result = transcribeRequestSchema.safeParse({ audioBase64: oversized });
  assert.equal(result.success, false);
});

test('rejects non-base64 payloads and unsupported mime types', () => {
  assert.equal(transcribeRequestSchema.safeParse({ audioBase64: 'not base64!!' }).success, false);
  assert.equal(
    transcribeRequestSchema.safeParse({ audioBase64: tinyAudio, mimeType: 'application/x-msdownload' })
      .success,
    false,
  );
});

test('rejects path traversal in fileName and malformed language codes', () => {
  assert.equal(
    transcribeRequestSchema.safeParse({ audioBase64: tinyAudio, fileName: '../secret.m4a' }).success,
    false,
  );
  assert.equal(
    transcribeRequestSchema.safeParse({ audioBase64: tinyAudio, language: 'english please' }).success,
    false,
  );
});

test('exceedsAudioSizeCap enforces the decoded byte limit', () => {
  assert.equal(exceedsAudioSizeCap(Buffer.alloc(0)), true);
  assert.equal(exceedsAudioSizeCap(Buffer.alloc(MAX_AUDIO_BYTES)), false);
  assert.equal(exceedsAudioSizeCap(Buffer.alloc(MAX_AUDIO_BYTES + 1)), true);
});
