// Server-side PDF text extraction.
// Treats uploaded files as untrusted: validates mime/size and rejects empty/scanned PDFs.

import pdfParse from 'pdf-parse';
import OpenAI from 'openai';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface ExtractedPdf {
  text: string;
  pages: number;
}

async function extractScannedPdf(buffer: Buffer, pages = 0): Promise<ExtractedPdf> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Could not extract readable text from this PDF. It may be scanned; configure OPENAI_API_KEY for PDF OCR or upload a text-based PDF.'
    );
  }

  const openai = new OpenAI({ apiKey, baseURL: process.env.OPENAI_BASE_URL });
  const response = await openai.responses.create({
    model: process.env.VISION_MODEL ?? process.env.OPENAI_MODEL ?? 'gpt-4o-mini',
    input: [
      {
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: 'Transcribe the educational text in this PDF faithfully. Preserve headings, lists, formulas, and table values. Do not summarize, infer missing text, or add commentary.',
          },
          {
            type: 'input_file',
            filename: 'source.pdf',
            file_data: `data:application/pdf;base64,${buffer.toString('base64')}`,
          },
        ],
      },
    ],
  });
  const text = (response.output_text ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 50) {
    throw new Error('OCR could not extract enough readable text from this scanned PDF.');
  }
  return { text, pages };
}

export async function extractPdf(buffer: Buffer): Promise<ExtractedPdf> {
  if (buffer.length === 0) throw new Error('Empty file');
  if (buffer.length > MAX_UPLOAD_BYTES) throw new Error('File too large');

  // Basic magic-number check for PDF
  if (!buffer.slice(0, 5).toString('ascii').startsWith('%PDF')) {
    throw new Error('Not a valid PDF file');
  }

  let parsed: Awaited<ReturnType<typeof pdfParse>>;
  try {
    parsed = await pdfParse(buffer);
  } catch {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error(
        'Could not read this PDF. It may be scanned; configure OPENAI_API_KEY for PDF OCR or upload a text-based PDF.'
      );
    }
    return extractScannedPdf(buffer);
  }
  const text = (parsed.text ?? '').replace(/\s+/g, ' ').trim();

  if (text.length < 50) {
    return extractScannedPdf(buffer, parsed.numpages ?? 0);
  }

  return { text, pages: parsed.numpages ?? 0 };
}
