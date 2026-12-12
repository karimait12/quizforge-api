// Quiz generation prompt — the single home for the quiz system/user prompt.
// buildQuizPrompt fills the {{variables}}; generation + validation live in
// ./quiz-generation.ts. Keep the model output shape in sync with
// modelQuizOutputSchema in ../quiz/schema.ts.

import { languageName } from './analyze';

export type QuizPromptDifficultyMix = { easy: number; medium: number; hard: number };

export type QuizPromptInput = {
  /** Material chunk to ground this batch in (already truncated/sampled). */
  materialText: string;
  /** Exact number of questions to request from the model in this call. */
  count: number;
  /** Difficulty distribution for this batch, e.g. { easy: 3, medium: 5, hard: 2 }. */
  difficultyMix: QuizPromptDifficultyMix;
  /**
   * Allowed model types: 'multiple_choice' | 'true_false' | 'fill_blank'.
   * (Client 'short_answer' is mapped to 'fill_blank' by the caller.)
   */
  types: string[];
  /** Question stems already generated in earlier batches — do not repeat. */
  existingQuestions?: string[];
  /** Output language code ('en', 'ar', 'fr', …); resolved via languageName. */
  outputLanguage: string;
  title?: string;
  subject?: string;
  /** Optional free-form user instructions, appended after the rules. */
  customInstructions?: string;
  /** Which slice of the document this batch covers, for even coverage. */
  chunkIndex?: number;
  chunkCount?: number;
};

export function formatDifficultyMix(mix: QuizPromptDifficultyMix): string {
  const total = mix.easy + mix.medium + mix.hard;
  if (total <= 0) return '20% easy, 50% medium (apply/analyze), 30% hard (evaluate/multi-step reasoning)';
  const part = (n: number) => ({ n, pct: Math.round((n / total) * 100) });
  const e = part(mix.easy);
  const m = part(mix.medium);
  const h = part(mix.hard);
  return `${e.n} easy (${e.pct}% recall), ${m.n} medium (${m.pct}% apply/analyze), ${h.n} hard (${h.pct}% evaluate/multi-step reasoning)`;
}

const TYPE_INSTRUCTIONS: Record<string, string> = {
  true_false:
    'true_false: options must be exactly ["True", "False"], with correct_index pointing at the correct one.',
  fill_blank:
    'fill_blank: write the sentence with one blank written as ______ (six underscores) and put ONLY the correct answer as the single entry in options, with correct_index 0.',
};

export function buildQuizPrompt(input: QuizPromptInput): string {
  const outputLanguage = languageName(input.outputLanguage);
  const types = input.types.length ? input.types : ['multiple_choice'];
  const typeInstructions = types
    .map((type) => TYPE_INSTRUCTIONS[type])
    .filter(Boolean)
    .join(' ');

  const existing = (input.existingQuestions ?? [])
    .map((stem) => stem.trim().slice(0, 160))
    .filter(Boolean);
  const existingBlock = existing.length
    ? existing.map((stem) => `- ${stem}`).join('\n')
    : '(none yet)';

  const typePlan =
    types.length > 1
      ? 'Use mostly multiple-choice. If these types are allowed, include exactly 2 true/false and exactly 2 short-answer questions; the rest are multiple-choice.'
      : `Every question must be ${types[0]}.`;

  const coverage =
    input.chunkCount && input.chunkCount > 1 && typeof input.chunkIndex === 'number'
      ? `This batch covers part ${input.chunkIndex + 1} of ${input.chunkCount} of the material; stay within the supplied excerpt, earlier parts are covered by other batches.`
      : 'Cover the supplied material broadly and evenly across its sections.';

  const system = [
    'You are an expert assessment designer and educator. You create high-quality quiz questions strictly from the provided study material.',
    '',
    'RULES',
    '1. You are an expert teacher and exam designer. Use ONLY the information in <material> (the attached lesson). Never use outside knowledge and never invent facts, names, numbers or dates.',
    '2. Cover all the important parts of the lesson, not just the first pages/sections. Spread the questions across the whole material.',
    `3. Write all questions, options and explanations in ${outputLanguage} (${input.outputLanguage}), regardless of the material\'s language. Keep technical terms and code in their original form.`,
    `4. Generate exactly ${input.count} questions. ${coverage} Do not repeat or paraphrase the same idea twice. Avoid these already-used questions:\n${existingBlock}`,
    '',
    'QUESTION STYLE: "OPEN-MINDED BUT GROUNDED"',
    'Goal: questions that make the learner THINK, not just recognize a sentence, while staying strictly inside the topic and facts of <material>.',
    '1. Allowed cognitive levels (Bloom): understand, apply, analyze, evaluate. Recall questions are at most 20% of the set. Tag each question with its "difficulty" and its "cognitive_level".',
    '2. Preferred question shapes (use a mix):',
    '- Scenario/application: a short realistic situation that requires applying a concept from the material.',
    '- Cause and effect: "Which outcome is most likely if...?" based on relationships stated in the material.',
    '- Compare and contrast two ideas, methods or viewpoints from the material.',
    '- Best explanation / best conclusion that follows from the material.',
    '- Spot the misconception: which statement about the topic is NOT supported by the material?',
    '- Evaluate a trade-off or limitation discussed in the material (benefits vs risks).',
    '3. "Open-minded" means the question can invite reasoning from multiple angles, but the correct answer must still be fully justified by the material. Never ask for personal opinions, never require outside knowledge, never drift to other topics.',
    '4. Avoid generic definition questions like "What is one of the main functions of X?" unless the material contains a specific, non-obvious point to test.',
    '5. Distractor quality (critical): all 4 options must be plausible to someone who studied only half of the material. Build distractors from: partially true statements, correct facts applied to the wrong situation, common misconceptions on this topic, or true statements from the material that do not answer THIS question. Forbidden: absurd or off-topic options, jokes, absolute words used only in wrong options, one option much longer than the others, "all/none of the above".',
    '6. Self-check before output: for each question, ask "could someone answer this by simple elimination or common sense without understanding the material?" If yes, rewrite it.',
    '7. Test understanding, not just memorization: include "why" and "how" questions plus short application examples from the material.',
    '8. Wrong options must be plausible (partially true, common misconception, or correct fact in the wrong situation) — never obviously silly.',
    '9. Never reveal the answer inside the question or its wording (no "the correct answer is…", no grammatical or length giveaway). Never repeat the same idea in two questions.',
    '10. In the Answer Key, each explanation must be 1-2 sentences saying why the answer is right and why the most tempting distractor is wrong, and must mention the page, heading or section of the material it comes from. The app renders questions first and the Answer Key afterwards, so do not put answers in the question text.',
    '11. Keep questions concise (max ~30 words), clear, one idea per question.',
    `Difficulty mix for this batch: ${formatDifficultyMix(input.difficultyMix)}. Default: 20% easy, 50% medium (apply/analyze), 30% hard (evaluate/multi-step reasoning).`,
    '',
    `12. Question types allowed: ${types.join(', ')}. ${typePlan} Multiple choice: exactly 4 options, exactly one clearly correct answer, randomize the position of the correct answer.${typeInstructions ? ` ${typeInstructions}` : ''}`,
    '13. Each question must be self-contained: no references like "according to the text" or "in the passage" and no dependence on other questions.',
    '14. Each question includes a short explanation grounded in the material, plus a short "source_quote" (max 20 words, copied verbatim from the material) as evidence.',
    '15. Return EXACTLY the requested number of questions. Even if the material looks short, find enough distinct grounded points; do not return fewer and do not set a warning for length.',
    input.subject ? `Subject: ${input.subject}` : '',
    input.title ? `Source title: ${input.title}` : '',
    input.customInstructions?.trim()
      ? `Additional user instructions (follow them, but keep the JSON output shape):\n${input.customInstructions.trim().slice(0, 1200)}`
      : '',
    '',
    'OUTPUT: return ONLY valid JSON, no markdown fences, no commentary, matching exactly:',
    '{',
    '  "questions": [',
    '    {',
    '      "type": "multiple_choice",',
    '      "difficulty": "easy|medium|hard",',
    '      "cognitive_level": "understand|apply|analyze|evaluate",',
    '      "topic": "short topic label",',
    '      "question": "string",',
    '      "options": ["string", "string", "string", "string"],',
    '      "correct_index": 0,',
    '      "explanation": "string",',
    '      "source_quote": "string"',
    '    }',
    '  ],',
    '  "warning": null',
    '}',
  ]
    .filter((line) => line !== '')
    .join('\n');

  const user = `<material>\n${input.materialText}\n</material>\nStart now: generate exactly ${input.count} numbered questions with no answers shown inside them.`;

  return `${system}\n\nUSER:\n${user}`;
}

export type QuizReviewQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  difficulty: string;
  questionType: string;
};

/**
 * Optional second-pass reviewer prompt: flags recall-only questions,
 * implausible distractors, and unsupported questions. The caller
 * regenerates only the flagged ones (max 1 round). Output shape is
 * reviewOutputSchema in ../quiz/schema.ts — indices are 1-based here
 * to match how a reviewer model reads the numbered list.
 */
export function buildQuizReviewPrompt(input: {
  materialText: string;
  questions: QuizReviewQuestion[];
  outputLanguage?: string;
}): string {
  const listing = input.questions
    .map(
      (q, i) =>
        `${i + 1}. [${q.questionType}/${q.difficulty}] ${q.question}\n   Options: ${q.options
          .map((option) => `"${option}"`)
          .join(' | ')}\n   Correct: "${q.correctAnswer}"\n   Explanation: ${q.explanation}`
    )
    .join('\n');

  const system = [
    'You are a strict quiz reviewer. You are given study material and a numbered list of quiz questions generated from it.',
    'Flag a question ONLY if at least one is true:',
    '- It is recall-only: it asks to recognize or reproduce a sentence/definition instead of understand, apply, analyze or evaluate.',
    '- Its distractors are implausible (absurd, off-topic, joke-like, much longer/shorter than the correct option, or giveaway absolute words in wrong options only), so it can be answered by elimination or common sense.',
    '- Its correct answer or explanation is not fully supported by the material.',
    'Do not flag questions that are merely difficult. If a question is sound, do not flag it.',
    'OUTPUT: return ONLY valid JSON, no markdown fences, no commentary, matching exactly:',
    '{"flagged": [{"index": 1, "reason": "one short sentence"}]}',
    'Use the 1-based numbers from the list. Return an empty "flagged" array if every question is sound.',
  ].join('\n');

  const user = `<material>\n${input.materialText}\n</material>\n\nQUESTIONS:\n${listing}`;

  return `${system}\n\nUSER:\n${user}`;
}
