import assert from 'node:assert/strict';
import test from 'node:test';
import { extractImage } from './extract.ts';

test('image OCR sends image data and MIME type to the configured vision generator', async () => {
  let received: { base64: string; mimeType: string } | null = null;
  const result = await extractImage(Buffer.from('image bytes'), 'image/png', {
    generateText: async (base64, mimeType) => {
      received = { base64, mimeType };
      return '  Solve the equation: 2x + 4 = 10.  ';
    },
  });

  assert.deepEqual(received, {
    base64: Buffer.from('image bytes').toString('base64'),
    mimeType: 'image/png',
  });
  assert.equal(result.text, 'Solve the equation: 2x + 4 = 10.');
  assert.equal(result.kind, 'image');
});

test('image OCR reports the required Gemini key rather than an OpenAI key', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await assert.rejects(
      extractImage(Buffer.from('image bytes'), 'image/jpeg'),
      /GEMINI_API_KEY/
    );
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});
