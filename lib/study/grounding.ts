const MIN_REFERENCE_LENGTH = 20;
const EXCERPT_MARKER = /\[\s*(?:source\s+excerpt\s+)?\d+\s*\]/gi;
const ELLIPSIS = /(?:\.{3,}|…|\[\.\.\.\])/;

function normalizeForMatch(value: string): string {
  return value
    .normalize('NFKC')
    .replace(EXCERPT_MARKER, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase();
}

/**
 * AI providers sometimes quote excerpts with their injected labels
 * (`[Source excerpt 1]`, `[1]`) or stitch two quotes with an ellipsis.
 * Those wrappers are not part of the source, so strip them, then verify each
 * substantive quoted passage. Short truncation tails are ignored; every
 * remaining passage (>= 20 chars) must exist verbatim in the source.
 */
export function isSourceReferenceSupported(sourceText: string, reference: unknown): reference is string {
  if (typeof reference !== 'string') return false;

  const cleaned = reference.normalize('NFKC').replace(EXCERPT_MARKER, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length < MIN_REFERENCE_LENGTH) return false;

  const source = normalizeForMatch(sourceText);
  const segments = cleaned
    .split(ELLIPSIS)
    .map((segment) => segment.replace(/\s+/g, ' ').trim())
    .filter((segment) => segment.length >= MIN_REFERENCE_LENGTH);

  if (segments.length === 0) {
    return source.includes(normalizeForMatch(cleaned));
  }

  return segments.every((segment) => source.includes(normalizeForMatch(segment)));
}

export function supportedItems<T extends { sourceReference?: unknown }>(
  items: T[],
  sourceText: string
): T[] {
  return items.filter((item) => isSourceReferenceSupported(sourceText, item.sourceReference));
}

export function sampleSourceText(sourceText: string, maxChars = 16_000): string {
  const clean = sourceText.replace(/\r\n?/g, '\n').trim();
  if (clean.length <= maxChars) return clean;

  const excerptCount = Math.ceil(clean.length / maxChars);
  const excerptSize = Math.floor((maxChars - excerptCount * 32) / excerptCount);
  const excerpts: string[] = [];

  for (let index = 0; index < excerptCount; index += 1) {
    const idealStart =
      excerptCount === 1
        ? 0
        : Math.floor((index * (clean.length - excerptSize)) / (excerptCount - 1));
    const lineStart = index === 0 ? 0 : clean.indexOf('\n', idealStart);
    const wordBoundary = lineStart < 0 ? clean.indexOf(' ', idealStart) : lineStart;
    const safeStart =
      index === 0 || wordBoundary < 0 ? (index === 0 ? 0 : idealStart) : wordBoundary + 1;
    excerpts.push(`[Source excerpt ${index + 1}]\n${clean.slice(safeStart, safeStart + excerptSize)}`);
  }

  return excerpts.join('\n\n');
}
