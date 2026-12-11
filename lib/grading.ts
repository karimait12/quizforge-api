// Server-side short-answer grading.
//
// Mirrors the on-device pipeline in `src/lib/grading` so the score the user
// sees while offline matches the score stored in the database:
//   exact (MCQ / true-false) -> normalize -> bounded fuzzy -> batched AI judge.
// Numbers, dates and formulas are strict and never fuzzy-matched or AI-judged.

import { getProvider } from '@/lib/ai/provider';

export type GradingQuestion = {
  id: string;
  question_type: string;
  question_text: string;
  correct_answer: string;
  accepted_answers?: string[] | null;
  strict?: boolean | null;
};

export type GradedAnswer = {
  questionId: string;
  correct: boolean;
  layer: 'exact' | 'normalize' | 'fuzzy' | 'ai' | 'strict' | 'wrong';
  reason?: string;
};

const PUNCTUATION = /['`´ʼ‘’‛`"„«»‹›.,!?;:()[\]{}<>/\\|_‑–—−-]/g;
const ARABIC_DIACRITICS = /[\u0300-\u036f\u064b-\u065f\u0670]/g;
const MONTH_WORDS =
  /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/;

function stripDiacritics(value: string): string {
  return value.normalize('NFKD').replace(ARABIC_DIACRITICS, '');
}

export function normalizeKey(input: string | null | undefined): string {
  let value = (input ?? '').toLowerCase().trim();
  value = value.replace(/\s+/g, ' ');
  value = stripDiacritics(value);
  value = value.replace(PUNCTUATION, '');
  value = value.replace(/\s+/g, ' ').trim();
  value = value.replace(/^(the|a|an)\s+/, '');
  return value.replace(/\s+/g, '');
}

function isNumberOrDate(key: string, raw?: string): boolean {
  if (!key) return false;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(key)) return true;
  if (/\d/.test(key) && MONTH_WORDS.test(key)) return true;
  if (/^\d+(st|nd|rd|th)?[a-z]+\d*$/.test(key) && MONTH_WORDS.test(key)) return true;
  if (raw && /^\s*\d{1,4}[\s/.-]+\d{1,2}[\s/.-]+\d{2,4}\s*$/.test(raw)) return true;
  return false;
}

function isFormula(raw: string): boolean {
  return /[\d\u00b2\u00b3\u00b9\u2070-\u2079]/.test(raw) && /[=+×÷^√*/\\\-\u2212]/.test(raw);
}

function isStrictAnswer(raw: string): boolean {
  const key = normalizeKey(raw);
  return isNumberOrDate(key, raw) || isFormula(raw);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let previous = new Array<number>(b.length + 1);
  let current = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) previous[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution);
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return previous[b.length];
}

function fuzzyMatches(userKey: string, candidateKey: string): boolean {
  if (!userKey || !candidateKey) return false;
  if (userKey.length < 4 || candidateKey.length < 4) return false;
  if (isNumberOrDate(userKey) || isNumberOrDate(candidateKey)) return false;

  const length = Math.max(userKey.length, candidateKey.length);
  const threshold = length <= 7 ? 1 : 2;
  if (Math.abs(userKey.length - candidateKey.length) > threshold) return false;
  return levenshtein(userKey, candidateKey) <= threshold;
}

type JudgeItem = {
  id: string;
  question: string;
  correctAnswer: string;
  acceptedAnswers: string[];
  userAnswer: string;
};

function buildJudgePrompt(items: JudgeItem[]): string {
  return [
    'You are a strict educational grading judge.',
    'For each item, decide whether the user answer is semantically equivalent to the correct answer.',
    'Accept spelling variants, transliterations, abbreviations, synonyms, different word order,',
    'and partial answers that clearly contain the key idea.',
    'Reject answers that are different, vague, or wrong. Do not infer facts not in the answer.',
    'Return STRICT JSON ONLY: an array of objects with exactly these fields:',
    '[{"id": string, "correct": boolean, "reason": string}]',
    'Include exactly one object for every id below, in any order. No markdown, no prose.',
    'Items:',
    JSON.stringify(items),
  ].join('\n');
}

function parseJudgeVerdicts(raw: string, ids: string[]): Map<string, { correct: boolean; reason: string }> {
  let text = (raw ?? '').trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (!text.startsWith('[')) {
    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    if (start !== -1 && end > start) text = text.slice(start, end + 1);
  }

  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error('Judge response is not an array');

  const expected = new Set(ids);
  const verdicts = new Map<string, { correct: boolean; reason: string }>();
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, correct, reason } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || !expected.has(id) || verdicts.has(id)) continue;
    if (typeof correct !== 'boolean') continue;
    verdicts.set(id, { correct, reason: typeof reason === 'string' ? reason : '' });
  }
  return verdicts;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('AI grading timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export async function gradeAttempt(
  questions: GradingQuestion[],
  answers: Record<string, string>
): Promise<GradedAnswer[]> {
  const results: GradedAnswer[] = new Array(questions.length);
  const pending: { index: number; question: GradingQuestion; userAnswer: string }[] = [];

  questions.forEach((question, index) => {
    const userAnswer = String(answers[question.id] ?? '');
    const canonical = String(question.correct_answer ?? '');

    if (question.question_type !== 'short_answer') {
      const isExact = userAnswer.toLowerCase().trim() === canonical.toLowerCase().trim();
      results[index] = {
        questionId: question.id,
        correct: isExact,
        layer: isExact ? 'exact' : 'wrong',
        reason: isExact ? undefined : 'Exact match required',
      };
      return;
    }

    if (!userAnswer.trim()) {
      results[index] = {
        questionId: question.id,
        correct: false,
        layer: 'wrong',
        reason: 'No answer provided',
      };
      return;
    }

    const userKey = normalizeKey(userAnswer);
    const canonicalKey = normalizeKey(canonical);
    const accepted = Array.isArray(question.accepted_answers)
      ? question.accepted_answers.map((value) => String(value))
      : [];

    if (userKey && userKey === canonicalKey) {
      results[index] = { questionId: question.id, correct: true, layer: 'normalize' };
      return;
    }

    const acceptedMatch = accepted.find((answer) => normalizeKey(answer) === userKey);
    if (acceptedMatch !== undefined) {
      results[index] = {
        questionId: question.id,
        correct: true,
        layer: 'normalize',
        reason: `Matched accepted answer: ${acceptedMatch}`,
      };
      return;
    }

    const strict = question.strict === true || isStrictAnswer(canonical);
    if (!strict) {
      const candidates = [canonical, ...accepted];
      const fuzzy = candidates.some((candidate) => fuzzyMatches(userKey, normalizeKey(candidate)));
      if (fuzzy) {
        results[index] = {
          questionId: question.id,
          correct: true,
          layer: 'fuzzy',
          reason: 'Close spelling variant',
        };
        return;
      }
    } else {
      results[index] = {
        questionId: question.id,
        correct: false,
        layer: 'strict',
        reason: 'Strict exact match required for numbers, dates, and formulas',
      };
      return;
    }

    pending.push({ index, question, userAnswer });
  });

  if (pending.length === 0) return results;

  const ids = pending.map((entry) => entry.question.id);
  let verdicts = new Map<string, { correct: boolean; reason: string }>();

  if (process.env.AI_GRADING_ENABLED !== 'false') {
    try {
      const items: JudgeItem[] = pending.map((entry) => ({
        id: entry.question.id,
        question: entry.question.question_text,
        correctAnswer: entry.question.correct_answer,
        acceptedAnswers: Array.isArray(entry.question.accepted_answers)
          ? entry.question.accepted_answers
          : [],
        userAnswer: entry.userAnswer,
      }));
      const response = await withTimeout(getProvider().generate(buildJudgePrompt(items)), 15_000);
      verdicts = parseJudgeVerdicts(response.text, ids);
    } catch {
      // Fall through: unmatched short answers are marked wrong rather than
      // failing the whole submission.
    }
  }

  for (const entry of pending) {
    const verdict = verdicts.get(entry.question.id);
    results[entry.index] = verdict
      ? {
          questionId: entry.question.id,
          correct: verdict.correct,
          layer: 'ai',
          reason: verdict.reason,
        }
      : {
          questionId: entry.question.id,
          correct: false,
          layer: 'ai',
          reason: 'AI grading unavailable; marked wrong',
        };
  }

  return results;
}
