// Deterministic source analysis for the study-material flow.
// Detects the document language, title, chapter/section structure, important
// concepts and definition-like sentences. This runs without an AI call so the
// processing screen is fast and never claims success for an unreadable file.

export type StudyChapter = {
  title: string;
  excerpt: string;
  wordCount: number;
};

export type StudyDefinition = {
  term: string;
  definition: string;
};

export type SourceAnalysis = {
  title: string;
  language: string;
  wordCount: number;
  chapters: StudyChapter[];
  keyConcepts: string[];
  definitions: StudyDefinition[];
  paragraphCount: number;
};

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ar: 'Arabic',
  fr: 'French',
  es: 'Spanish',
  de: 'German',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  pt: 'Portuguese',
  it: 'Italian',
  ru: 'Russian',
  hi: 'Hindi',
  tr: 'Turkish',
};

export function languageName(code: string): string {
  return LANGUAGE_NAMES[code] ?? LANGUAGE_NAMES.en;
}

export function isRTLLanguage(code: string): boolean {
  return code === 'ar' || code === 'he' || code === 'fa' || code === 'ur';
}

/** Detect the dominant language from script ranges and common function words. */
export function detectStudyLanguage(text: string): string {
  const sample = text.slice(0, 12_000);

  if (/[\u0600-\u06FF]/.test(sample)) return 'ar';
  if (/[\u0590-\u05FF]/.test(sample)) return 'he';
  if (/[\u0900-\u097F]/.test(sample)) return 'hi';
  if (/[\u4E00-\u9FFF]/.test(sample)) return 'zh';
  if (/[\u3040-\u30FF]/.test(sample)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(sample)) return 'ko';
  if (/[\u0400-\u04FF]/.test(sample)) return 'ru';

  const lower = ` ${sample.toLowerCase()} `;
  const score = (words: string[]) =>
    words.reduce((total, word) => {
      const matches = lower.split(` ${word} `).length - 1;
      return total + matches;
    }, 0);

  const scores: Record<string, number> = {
    fr: score(['le', 'la', 'les', 'des', 'est', 'une', 'dans', 'pour', 'avec', 'que']),
    es: score(['el', 'la', 'los', 'las', 'una', 'es', 'en', 'por', 'con', 'que', 'del']),
    de: score(['der', 'die', 'das', 'und', 'ist', 'ein', 'eine', 'mit', 'für', 'nicht']),
    pt: score(['os', 'as', 'uma', 'não', 'em', 'por', 'com', 'para', 'dos', 'das']),
    it: score(['il', 'lo', 'gli', 'una', 'sono', 'per', 'con', 'che', 'della', 'dei']),
    tr: score(['bir', 've', 'bu', 'için', 'ile', 'olan', 'olarak', 'değil']),
    en: score(['the', 'and', 'of', 'to', 'in', 'is', 'that', 'for', 'with', 'this']),
  };

  let best = 'en';
  let bestScore = 0;
  for (const [code, value] of Object.entries(scores)) {
    if (value > bestScore) {
      best = code;
      bestScore = value;
    }
  }
  return best;
}

const STOPWORDS = new Set(
  `the a an and or but of to in on at for with from by as is are was were be been being this that these those it its
  we you they he she i not no do does did can could should would will may might must about into over under than then
  there their they're your our his her them us also more most other some such only own same so very just if because
  le la les des est une un et en dans pour avec que qui sur par au aux ce cette ces son sa ses ils elles nous vous
  el los las una es en por con que del se su sus como mas pero para
  der die das und ist ein eine mit für nicht von zu den dem des sich auf als auch es im
  bir ve bu için ile olan olarak değil da de ki
  من في على إلى عن أن إن كان كانت هذا هذه ذلك تلك مع أو ثم قد كل بعض غير بين
  e o a os as um uma de do da dos das em no na por para com que se sua seu
  و في من إلى على أن إن كان هذا هذه ذلك مع أو ثم`
    .split(/\s+/)
    .filter(Boolean)
);

const HEADING_PATTERN = /^(?:chapter|unit|section|part|lesson|module|الوحدة|الفصل|الباب|القسم|المقدمة|مقدمة)\b/i;
const NUMBERED_HEADING = /^(?:\d{1,2}[.)]?\s+|[IVXLC]{1,5}[.)]\s+)/;
const DEFINITION_PATTERN =
  /^([A-Z][\p{L}\p{N}\s'-]{1,48}?)\s*(?::|–|—|-|\bis\b|\bare\b|\brefers to\b|\bmeans\b|\bis defined as\b|\bهو\b|\bهي\b|\bتعني\b)\s*(.{8,320})$/u;

function cleanLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function looksLikeHeading(line: string): boolean {
  const trimmed = line.replace(/^#+\s*/, '').trim();
  if (!trimmed) return false;
  if (trimmed.length > 90) return false;
  if (HEADING_PATTERN.test(trimmed) || NUMBERED_HEADING.test(trimmed)) return true;
  // Short title-cased / upper-case lines without terminal punctuation.
  const letters = trimmed.replace(/[^\p{L}]/gu, '');
  if (!letters) return false;
  const isUpper = letters === letters.toUpperCase() && letters.length > 2;
  const titleCase = /^\p{Lu}/u.test(trimmed) && !/[.!?]$/.test(trimmed);
  return isUpper || (titleCase && trimmed.split(' ').length <= 8);
}

function deriveTitle(text: string, fallback: string): string {
  const lines = text
    .split('\n')
    .map(cleanLine)
    .filter(Boolean)
    .slice(0, 12);

  for (const line of lines) {
    const candidate = line.replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim();
    if (candidate.length >= 4 && candidate.length <= 90 && !/^(page|slide)\s+\d+/i.test(candidate)) {
      return candidate;
    }
  }

  const base = fallback.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return base || 'Untitled Study Set';
}

function buildChapters(text: string): StudyChapter[] {
  const lines = text.split('\n');
  const chapters: StudyChapter[] = [];
  let currentTitle: string | null = null;
  let currentLines: string[] = [];

  const flush = () => {
    if (!currentTitle) return;
    const body = currentLines.join(' ').trim();
    chapters.push({
      title: currentTitle,
      excerpt: body.slice(0, 240),
      wordCount: body ? body.split(/\s+/).length : 0,
    });
  };

  for (const rawLine of lines) {
    const line = cleanLine(rawLine);
    if (!line) continue;
    if (looksLikeHeading(line)) {
      flush();
      currentTitle = line.replace(/^#+\s*/, '').replace(/^[\d.)\s]+/, '').slice(0, 90);
      currentLines = [];
    } else {
      if (!currentTitle) currentTitle = 'Overview';
      currentLines.push(line);
    }
    if (chapters.length >= 24) break;
  }
  flush();

  const meaningful = chapters.filter((chapter) => chapter.wordCount > 0 || chapter.excerpt);
  if (meaningful.length >= 2) return meaningful.slice(0, 24);

  // Fallback: split the text into roughly equal chunks so the UI still shows
  // the document's flow instead of inventing chapters.
  const paragraphs = text.split(/\n{2,}/).map(cleanLine).filter(Boolean);
  const chunkSize = Math.max(1, Math.ceil(paragraphs.length / 6));
  const fallback: StudyChapter[] = [];
  for (let index = 0; index < paragraphs.length; index += chunkSize) {
    const chunk = paragraphs.slice(index, index + chunkSize);
    const body = chunk.join(' ');
    fallback.push({
      title: `Part ${fallback.length + 1}`,
      excerpt: body.slice(0, 240),
      wordCount: body.split(/\s+/).length,
    });
    if (fallback.length >= 12) break;
  }
  return fallback;
}

function buildConcepts(text: string): string[] {
  const counts = new Map<string, number>();
  const words = text.match(/[\p{L}][\p{L}\p{N}'-]{3,}/gu) ?? [];

  for (const raw of words) {
    const word = raw.toLowerCase().replace(/^['-]+|['-]+$/g, '');
    if (word.length < 4 || STOPWORDS.has(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }

  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([word]) => word.charAt(0).toUpperCase() + word.slice(1));
}

function buildDefinitions(text: string): StudyDefinition[] {
  const definitions: StudyDefinition[] = [];
  const seen = new Set<string>();
  const sentences = text.split(/(?<=[.!?؟])\s+|\n+/);

  for (const sentence of sentences) {
    const match = sentence.trim().match(DEFINITION_PATTERN);
    if (!match) continue;
    const term = cleanLine(match[1]);
    const definition = cleanLine(match[2]);
    if (term.length < 2 || term.length > 48 || definition.length < 8) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    definitions.push({ term, definition: definition.slice(0, 300) });
    if (definitions.length >= 12) break;
  }

  return definitions;
}

export function analyzeSource(input: { text: string; fileName?: string }): SourceAnalysis {
  const text = input.text.replace(/\r\n?/g, '\n').trim();
  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;

  return {
    title: deriveTitle(text, input.fileName ?? 'Untitled Study Set'),
    language: detectStudyLanguage(text),
    wordCount,
    chapters: buildChapters(text),
    keyConcepts: buildConcepts(text),
    definitions: buildDefinitions(text),
    paragraphCount: text.split(/\n{2,}/).filter((paragraph) => paragraph.trim()).length,
  };
}
