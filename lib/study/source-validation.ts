export const MIN_SOURCE_TEXT_LENGTH = 200;

export const INSUFFICIENT_SOURCE_TEXT_MESSAGE =
  'Could not read enough text from this material. Add more content or upload a text-based PDF.';

export function validateSourceText(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < MIN_SOURCE_TEXT_LENGTH) {
    throw new Error(INSUFFICIENT_SOURCE_TEXT_MESSAGE);
  }
  return text;
}
