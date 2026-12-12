import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRequestedQuestionCount,
  MIN_QUESTION_COUNT,
  MAX_QUESTION_COUNT,
} from '../quiz/schema.ts';
import {
  dedupeQuestions,
  difficultyMixFor,
  estimateSupportedQuestionCount,
  generateQuizQuestions,
  normalizeQuestionKey,
  transformModelQuestion,
  QuizGenerationError,
  type QuizBatchArgs,
  type QuizBatchResult,
} from './quiz-generation.ts';
import { buildQuizPrompt, formatDifficultyMix } from './quiz-prompt.ts';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SENTENCES = [
  'Photosynthesis is the process by which green plants convert sunlight water and carbon dioxide into oxygen and glucose energy.',
  'The light dependent reactions split water molecules releasing oxygen as a byproduct inside chloroplasts.',
  'The Calvin cycle fixes carbon dioxide into organic molecules that eventually form glucose sugar.',
  'Chlorophyll absorbs light energy mainly in the blue and red portions of the spectrum.',
  'Light intensity carbon dioxide concentration and temperature influence the rate of photosynthesis strongly.',
  'ATP and NADPH are energy carriers produced during the light dependent reactions stage.',
  'Limiting factors cap the overall rate when one required resource becomes scarce.',
  'Nearly all life on Earth depends directly or indirectly on photosynthesis for energy.',
];

function makeText(sentenceCount: number): string {
  const parts: string[] = [];
  while (parts.length < sentenceCount) parts.push(...SENTENCES);
  return parts.slice(0, sentenceCount).join(' ');
}

function quoteFor(text: string, index = 0): string {
  const sentences = text.split('.').map((s) => s.trim()).filter(Boolean);
  return sentences[index % sentences.length] + '.';
}

type FakeQuestion = {
  type: string;
  difficulty: string;
  cognitive_level: string;
  topic: string;
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
  source_quote: string;
};

function fakeMc(text: string, n: number, variant = ''): FakeQuestion {
  // Distinct stems per n (token overlap kept below the 0.8 Jaccard cutoff).
  const topics = [
    'chloroplast structure', 'water splitting', 'carbon fixation', 'light absorption',
    'energy carriers', 'limiting factors', 'oxygen release', 'glucose formation',
    'pigment function', 'leaf anatomy', 'reaction staging', 'spectrum range',
    'temperature effects', 'concentration effects', 'byproduct handling', 'sugar synthesis',
    'thylakoid membranes', 'stroma location', 'electron transport', 'proton gradient',
    'enzyme activity', 'RuBisCO function', 'triose phosphate', 'stomata regulation',
    'transpiration link', 'ecosystem energy', 'food chain base', 'atmospheric oxygen',
    'seasonal variation', 'altitude effects', 'photon capture', 'reaction center',
    'pigment absorption', 'water oxidation', 'carbon reduction', 'sugar export',
    'phloem loading', 'leaf respiration', 'photorespiration', 'bundle sheath',
    'mesophyll cells', 'guard cell turgor', 'root uptake', 'mineral transport',
    'soil moisture', 'drought stress', 'heat stress', 'cold acclimation',
    'growth hormones', 'seed germination', 'flowering trigger', 'pollination',
  ];
  const topic = topics[n % topics.length];
  return {
    type: 'multiple_choice',
    difficulty: ['easy', 'medium', 'hard'][n % 3],
    cognitive_level: ['understand', 'apply', 'analyze', 'evaluate'][n % 4],
    topic,
    question: `Which statement best describes ${topic}${variant}?`,
    options: [`The ${topic} account`, `An unrelated ${topic} claim`, `The opposite ${topic} claim`, `A fabricated ${topic} detail`],
    correct_index: 0,
    explanation: `The material supports the first account of ${topic}.`,
    source_quote: quoteFor(text, n),
  };
}

function batchResult(questions: FakeQuestion[]): QuizBatchResult {
  return {
    output: { questions: questions as never, warning: null },
    model: 'fake:model-1',
  };
}

// ---------------------------------------------------------------------------
// Count clamping + feasibility + mix
// ---------------------------------------------------------------------------

test('clampRequestedQuestionCount: default 10, floor, clamp [3, 50], never throws', () => {
  assert.equal(clampRequestedQuestionCount(undefined), 10);
  assert.equal(clampRequestedQuestionCount(null), 10);
  assert.equal(clampRequestedQuestionCount('x'), 10);
  assert.equal(clampRequestedQuestionCount(Number.NaN), 10);
  assert.equal(clampRequestedQuestionCount(1), MIN_QUESTION_COUNT);
  assert.equal(clampRequestedQuestionCount(2.9), MIN_QUESTION_COUNT);
  assert.equal(clampRequestedQuestionCount(7.6), 7);
  assert.equal(clampRequestedQuestionCount(10), 10);
  assert.equal(clampRequestedQuestionCount(1000), MAX_QUESTION_COUNT);
});

test('estimateSupportedQuestionCount scales with text length and caps at 50', () => {
  assert.equal(estimateSupportedQuestionCount(''), 1);
  assert.equal(estimateSupportedQuestionCount('x'.repeat(1200)), 2);
  assert.equal(estimateSupportedQuestionCount('x'.repeat(4800)), 8);
  assert.equal(estimateSupportedQuestionCount('x'.repeat(60000)), 50);
});

test('difficultyMixFor sums to the batch count and biases by base difficulty', () => {
  for (const n of [3, 5, 10, 30]) {
    const mix = difficultyMixFor(n, 'medium');
    assert.equal(mix.easy + mix.medium + mix.hard, n);
  }
  assert.deepEqual(difficultyMixFor(10, 'medium'), { easy: 2, medium: 5, hard: 3 });
  assert.ok(difficultyMixFor(10, 'easy').easy > difficultyMixFor(10, 'hard').easy);
  assert.match(formatDifficultyMix({ easy: 2, medium: 5, hard: 3 }), /2 easy \(20% recall\)/);
  assert.match(formatDifficultyMix({ easy: 2, medium: 5, hard: 3 }), /5 medium \(50% apply\/analyze\)/);
  assert.match(formatDifficultyMix({ easy: 2, medium: 5, hard: 3 }), /3 hard \(30% evaluate\/multi-step reasoning\)/);
});

// ---------------------------------------------------------------------------
// Dedupe
// ---------------------------------------------------------------------------

test('normalizeQuestionKey ignores case, punctuation and whitespace', () => {
  assert.equal(
    normalizeQuestionKey('  What is ATP?! '),
    normalizeQuestionKey('what is atp')
  );
});

test('dedupeQuestions drops exact and near duplicates, keeps distinct stems', () => {
  const items = [
    { questionText: 'Which molecule carries energy in the cell during photosynthesis.' },
    { questionText: 'which molecule carries energy in the cell during photosynthesis?' },
    { questionText: 'Which molecule carries energy in the cell during photosynthesis process today.' },
    { questionText: 'How does chlorophyll absorb blue and red light wavelengths.' },
  ];
  const { kept, duplicateCount } = dedupeQuestions(items);
  assert.equal(kept.length, 2);
  assert.equal(duplicateCount, 2);
});

// ---------------------------------------------------------------------------
// Per-item transform / validation
// ---------------------------------------------------------------------------

const SOURCE_TEXT = makeText(8);

test('transformModelQuestion maps multiple_choice and shuffles options keeping the answer', () => {
  const item = fakeMc(SOURCE_TEXT, 0);
  item.correct_index = 2;
  const out = transformModelQuestion(item, SOURCE_TEXT, () => 0);
  assert.ok(out);
  assert.equal(out.questionType, 'multiple_choice');
  assert.equal(out.correctAnswer, item.options[2]);
  assert.equal(out.options.length, 4);
  assert.ok(out.options.includes(out.correctAnswer));
  assert.equal(new Set(out.options).size, 4);
});

test('transformModelQuestion normalizes true_false and fill_blank', () => {
  const tf = transformModelQuestion(
    {
      type: 'true_false',
      difficulty: 'easy',
      cognitive_level: 'understand',
      topic: 'water',
      question: 'Does photosynthesis release oxygen into the air?',
      options: ['false', 'true'],
      correct_index: 1,
      explanation: 'Water splitting releases oxygen as a byproduct.',
      source_quote: quoteFor(SOURCE_TEXT, 1),
    },
    SOURCE_TEXT
  );
  assert.ok(tf);
  assert.deepEqual(tf.options, ['True', 'False']);
  assert.equal(tf.correctAnswer, 'True');

  const fb = transformModelQuestion(
    {
      type: 'fill_blank',
      difficulty: 'medium',
      cognitive_level: 'apply',
      topic: 'energy',
      question: 'Energy carriers produced in the light reactions are ______ and NADPH.',
      options: ['ATP'],
      correct_index: 0,
      explanation: 'The material names ATP and NADPH as the energy carriers.',
      source_quote: quoteFor(SOURCE_TEXT, 5),
    },
    SOURCE_TEXT
  );
  assert.ok(fb);
  assert.equal(fb.questionType, 'short_answer');
  assert.equal(fb.correctAnswer, 'ATP');
  assert.deepEqual(fb.options, []);
});

test('transformModelQuestion drops invalid items', () => {
  const base = fakeMc(SOURCE_TEXT, 0);
  // correct_index out of range
  assert.equal(transformModelQuestion({ ...base, correct_index: 9 }, SOURCE_TEXT), null);
  // duplicate options
  assert.equal(
    transformModelQuestion({ ...base, options: ['A', 'A', 'B', 'C'] }, SOURCE_TEXT),
    null
  );
  // only 3 options for multiple_choice
  assert.equal(transformModelQuestion({ ...base, options: ['A', 'B', 'C'] }, SOURCE_TEXT), null);
  // unsupported quote (invented text)
  assert.equal(
    transformModelQuestion(
      { ...base, source_quote: 'This sentence was invented and appears nowhere in the source material at all.' },
      SOURCE_TEXT
    ),
    null
  );
  // fill_blank without a blank marker
  assert.equal(
    transformModelQuestion(
      { ...base, type: 'fill_blank', question: 'Which carrier stores energy in cells overall today?', options: ['ATP'], correct_index: 0 },
      SOURCE_TEXT
    ),
    null
  );
  // question too short
  assert.equal(transformModelQuestion({ ...base, question: 'Short?' }, SOURCE_TEXT), null);
});

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

test('buildQuizPrompt fills count, mix, types, existing stems and wraps material', () => {
  const prompt = buildQuizPrompt({
    materialText: 'MATERIAL-BODY',
    count: 10,
    difficultyMix: { easy: 3, medium: 5, hard: 2 },
    types: ['multiple_choice', 'true_false', 'fill_blank'],
    existingQuestions: ['Previous stem about ATP?'],
    outputLanguage: 'ar',
    title: 'Bio',
    subject: 'Science',
  });
  assert.match(prompt, /Generate exactly 10 questions/);
  assert.match(prompt, /3 easy \(30% recall\)/);
  assert.match(prompt, /multiple_choice, true_false, fill_blank/);
  assert.match(prompt, /Previous stem about ATP\?/);
  assert.match(prompt, /<material>\nMATERIAL-BODY\n<\/material>/);
  assert.match(prompt, /generate exactly 10 numbered questions/);
  assert.match(prompt, /Arabic \(ar\)/);
  assert.match(prompt, /"correct_index": 0/);
  assert.match(prompt, /"source_quote": "string"/);
  assert.match(prompt, /"cognitive_level": "understand\|apply\|analyze\|evaluate"/);
  assert.match(prompt, /QUESTION STYLE: "OPEN-MINDED BUT GROUNDED"/);
  assert.match(prompt, /Spot the misconception/);
  assert.match(prompt, /simple elimination or common sense/);
  assert.match(prompt, /why the most tempting distractor is wrong/);
  assert.match(prompt, /20% easy, 50% medium \(apply\/analyze\), 30% hard \(evaluate\/multi-step reasoning\)/);
  assert.doesNotMatch(prompt, /Multiple choice quality:/);
});

// ---------------------------------------------------------------------------
// Batched generation (fake provider)
// ---------------------------------------------------------------------------

test('generateQuizQuestions: exact counts for 5 / 10 / 30 (batching at 10)', async () => {
  const longText = makeText(240); // ~27k chars → supports 45+

  for (const [requested, expectedBatches] of [[5, 1], [10, 1], [30, 3]] as const) {
    let calls = 0;
    let seq = 0;
    const result = await generateQuizQuestions(
      { text: longText, language: 'en', requestedCount: requested, questionTypes: ['multiple_choice'] },
      {
        generateBatch: async (args: QuizBatchArgs) => {
          calls += 1;
          const qs = Array.from({ length: args.count }, () => fakeMc(longText, seq++));
          return batchResult(qs);
        },
      }
    );
    assert.equal(result.returnedCount, requested, `count ${requested}`);
    assert.equal(result.requestedCount, requested);
    assert.equal(result.warning, null);
    assert.equal(calls, expectedBatches, `batches for ${requested}`);
  }
});

test('very short material still targets the selected count and reports any shortfall', async () => {
  const shortText = SENTENCES[0] + ' ' + SENTENCES[1]; // ~230 chars (min 200 validated upstream)
  const askedCounts: number[] = [];
  const result = await generateQuizQuestions(
    { text: shortText, language: 'en', requestedCount: 30 },
    {
      generateBatch: async (args) => {
        askedCounts.push(args.count);
        return batchResult([fakeMc(shortText, 0)]);
      },
    }
  );
  // The user's selection is never quietly reduced before generation.
  assert.equal(result.targetCount, 30);
  assert.equal(result.returnedCount, 1);
  assert.ok(askedCounts.length > 0 && askedCounts.every((count) => count === 10));
  assert.match(result.warning ?? '', /Generated 1 of 30 questions/);
});

test('long multi-section document: batches receive disjoint, covering chunks', async () => {
  const head = 'HEADMARKER ' + makeText(110) + ' ';
  const tail = 'TAILMARKER ' + makeText(110);
  const body = head + tail; // ~21k chars → supports 35, request 30 → 3 batches
  const chunks: string[] = [];
  let seq = 0;
  const result = await generateQuizQuestions(
    { text: body, language: 'en', requestedCount: 30 },
    {
      generateBatch: async (args) => {
        // Recover the material from the USER section's <material> block.
        const start = args.prompt.indexOf('\n<material>\n') + '\n<material>\n'.length;
        const end = args.prompt.indexOf('</material>');
        chunks.push(args.prompt.slice(start, end));
        const qs = Array.from({ length: args.count }, () => fakeMc(body, seq++));
        return batchResult(qs);
      },
    }
  );
  assert.equal(result.returnedCount, 30);
  assert.equal(chunks.length, 3);
  assert.match(chunks[0], /HEADMARKER/);
  assert.doesNotMatch(chunks[0], /TAILMARKER/);
  assert.doesNotMatch(chunks[2], /HEADMARKER/);
  assert.match(chunks.join(''), /TAILMARKER/);
});

test('duplicates across batches are dropped and topped up with fresh stems', async () => {
  const text = makeText(240);
  let seq = 0;
  let phase = 0;
  const result = await generateQuizQuestions(
    { text, language: 'en', requestedCount: 10 },
    {
      generateBatch: async (args) => {
        phase += 1;
        if (phase === 1) {
          // 10 requested, model returns only 6 (3 of them duplicates within the batch)
          const qs = Array.from({ length: 6 }, (_, i) => fakeMc(text, seq++));
          qs.push(qs[0], { ...qs[1] });
          return batchResult(qs);
        }
        const qs = Array.from({ length: args.count }, () => fakeMc(text, seq++));
        return batchResult(qs);
      },
    }
  );
  assert.equal(result.returnedCount, 10);
  assert.ok(result.duplicateCount >= 2);
  assert.ok(phase >= 2, 'top-up batch ran');
});

test('invalid model output on first attempt recovers via retry/top-up', async () => {
  const text = makeText(240);
  let calls = 0;
  const result = await generateQuizQuestions(
    { text, language: 'en', requestedCount: 5 },
    {
      generateBatch: async (args) => {
        calls += 1;
        if (calls === 1) throw new Error('AI returned invalid JSON.');
        return batchResult(Array.from({ length: args.count }, (_, i) => fakeMc(text, 100 + i)));
      },
    }
  );
  assert.equal(result.returnedCount, 5);
  assert.ok(calls >= 2);
});

test('timeout on a later batch returns partial progress instead of failing', async () => {
  const text = makeText(240);
  let seq = 0;
  let calls = 0;
  const partialSnapshots: number[][] = [];
  const result = await generateQuizQuestions(
    {
      text,
      language: 'en',
      requestedCount: 30,
      onPartial: (questions) => {
        partialSnapshots.push(questions.map((q) => q.questionText.length));
      },
    },
    {
      generateBatch: async (args) => {
        calls += 1;
        if (calls === 2) throw new Error('Timeout after 20000ms');
        return batchResult(Array.from({ length: args.count }, () => fakeMc(text, seq++)));
      },
    }
  );
  assert.equal(result.returnedCount, 10);
  assert.match(result.warning ?? '', /10 of 30/);
  assert.equal(partialSnapshots.length, 1);
});

test('total failure with no usable questions throws a coded QuizGenerationError', async () => {
  const text = makeText(240);
  await assert.rejects(
    generateQuizQuestions(
      { text, language: 'en', requestedCount: 5 },
      {
        generateBatch: async () => {
          throw new Error('AI returned invalid JSON.');
        },
      }
    ),
    (error: unknown) => error instanceof QuizGenerationError && error.code === 'AI_INVALID_OUTPUT'
  );

  await assert.rejects(
    generateQuizQuestions(
      { text, language: 'en', requestedCount: 5 },
      {
        generateBatch: async () => {
          throw new Error('Timeout after 20000ms');
        },
      }
    ),
    (error: unknown) => error instanceof QuizGenerationError && error.code === 'AI_TIMEOUT'
  );
});

test('Arabic material with English output (and vice versa) flows through the prompt', async () => {
  const arabicText = Array.from({ length: 12 }, () =>
    'التمثيل الضوئي هو العملية التي تحول ضوء الشمس والماء وثاني أكسيد الكربون إلى أكسجة وجلوكوز في النباتات الخضراء.'
  ).join(' ');
  const prompts: string[] = [];
  // The English quote is not in the Arabic text → every item is dropped by
  // grounding → coded AI_INVALID_OUTPUT. The prompt must still carry the
  // English output language and the untouched Arabic material.
  await assert.rejects(
    generateQuizQuestions(
      { text: arabicText, language: 'en', requestedCount: 3 },
      {
        generateBatch: async (args) => {
          prompts.push(args.prompt);
          const englishQuote = 'Photosynthesis converts sunlight water and carbon dioxide into oxygen and glucose.';
          const item = fakeMc(arabicText, 0);
          return batchResult([{ ...item, question: 'What does photosynthesis produce in plants?', source_quote: englishQuote }]);
        },
      }
    ),
    (error: unknown) => error instanceof QuizGenerationError && error.code === 'AI_INVALID_OUTPUT'
  );
  assert.match(prompts[0], /English \(en\)/);
  assert.match(prompts[0], /التمثيل الضوئي/);
});

test('valid Arabic questions with Arabic output validate and return', async () => {
  const arabicText = Array.from({ length: 12 }, () =>
    'التمثيل الضوئي هو العملية التي تحول ضوء الشمس والماء وثاني أكسيد الكربون إلى أكسجة وجلوكوز في النباتات الخضراء.'
  ).join(' ');
  const result = await generateQuizQuestions(
    { text: arabicText, language: 'ar', requestedCount: 3 },
    {
      generateBatch: async (args) => {
        assert.match(args.prompt, /Arabic \(ar\)/);
        const arabicQuestions = [
          'ما المواد التي تستهلكها عملية التمثيل الضوئي في النباتات الخضراء؟',
          'أين تحدث عملية التمثيل الضوئي داخل الخلية النباتية تحديدا؟',
          'ما الغاز الذي تطلقه النباتات كناتج ثانوي لهذه العملية الحيوية؟',
        ];
        const items = arabicQuestions.map((question, i) => ({
          ...fakeMc(arabicText, i),
          question,
          explanation: 'التمثيل الضوئي يحول ضوء الشمس إلى جلوكوز وأكسجين.',
        }));
        return batchResult(items);
      },
    }
  );
  assert.equal(result.returnedCount, 3);
  assert.equal(result.questions[0].correctAnswer.length > 0, true);
});

// ---------------------------------------------------------------------------
// OPEN-MINDED BUT GROUNDED: plausibility heuristics + Technology fixture
// ---------------------------------------------------------------------------

test('transformModelQuestion enforces cognitive_level and distractor plausibility guards', () => {
  const base = fakeMc(SOURCE_TEXT, 0);

  // cognitive_level is required by the schema.
  const { cognitive_level: _omit, ...withoutLevel } = base as unknown as Record<string, unknown>;
  void _omit;
  assert.equal(transformModelQuestion(withoutLevel, SOURCE_TEXT), null);

  // One option much longer than the others → implausible giveaway.
  assert.equal(
    transformModelQuestion(
      { ...base, options: ['Short option one', 'Short option two', 'Short option three', 'A considerably longer option that explains itself in far greater detail than any of the other choices ever could'] },
      SOURCE_TEXT
    ),
    null
  );

  // Absolute word only in wrong options → elimination giveaway.
  assert.equal(
    transformModelQuestion(
      { ...base, correct_index: 1, options: ['This always happens in every case', 'Performing tasks that require human intelligence', 'It never involves any digital tools', 'Everything becomes fully automatic'] },
      SOURCE_TEXT
    ),
    null
  );

  // "All of the above" is forbidden outright.
  assert.equal(
    transformModelQuestion({ ...base, options: ['Option alpha', 'Option beta', 'Option gamma', 'All of the above'] }, SOURCE_TEXT),
    null
  );

  // Over-long question (prompt asks for ~30 words max).
  const longQuestion = Array.from({ length: 65 }, (_, i) => `word${i}`).join(' ') + '?';
  assert.equal(transformModelQuestion({ ...base, question: longQuestion }, SOURCE_TEXT), null);

  // A scenario question with plausible, balanced distractors passes.
  const scenario = transformModelQuestion(
    {
      ...base,
      cognitive_level: 'apply',
      question: 'A rural clinic has no specialist nearby. Which approach best uses technology to close this gap?',
      options: [
        'Video consultations connecting local staff with remote specialists',
        'Shipping paper records by courier to a distant hospital weekly',
        'Requiring every patient to travel to the city for each visit',
        'Installing factory automation to speed up medicine production',
      ],
      correct_index: 0,
    },
    SOURCE_TEXT
  );
  assert.ok(scenario);
});

const TECHNOLOGY_TEXT = [
  'Artificial intelligence enables machines to perform tasks that typically require human intelligence, such as recognizing speech, understanding language, and making decisions in changing environments.',
  'Digital libraries make textbooks and research papers instantly available to students anywhere, replacing the need to visit physical archives for many everyday study tasks.',
  'Communication technologies allow people across continents to collaborate in real time through video calls, shared documents, and messaging platforms that update instantly.',
  'Automation in factories increases production speed and consistency, but it also reduces demand for repetitive manual labor and changes the skills workers need.',
  'Social media platforms connect friends and communities quickly, yet constant notifications can fragment attention and reduce time available for deep focused study.',
  'Online learning systems can adapt exercises to each learner pace, giving immediate feedback that helps students correct mistakes earlier than traditional classrooms.',
  'Dependence on digital devices creates new privacy risks, because personal data collected by apps can be exposed through breaches or misused for targeted advertising.',
  'Telemedicine uses video consultations and remote monitoring so patients in rural areas can reach doctors without traveling long distances to hospitals.',
  'Technology improves access to information, but information overload makes it harder for learners to judge which sources are reliable and trustworthy.',
  'Modern logistics systems rely on satellite navigation and automated scheduling to move goods faster and reduce fuel waste across long supply chains.',
  'Mobile banking apps let customers transfer money and check balances at any hour, reducing the need to visit a physical branch for routine transactions.',
  'Streaming services recommend entertainment based on viewing history, which keeps audiences engaged but can narrow exposure to unfamiliar viewpoints and genres.',
  'Cybersecurity specialists are increasingly needed because connected devices expand the surface that attackers can target in companies and public institutions.',
  'The digital divide means households without reliable internet still struggle to access online education, healthcare booking, and public services that others take for granted.',
  'Remote work tools let teams hold meetings and share files from home, cutting commuting time while sometimes blurring the boundary between work and rest.',
  'Smart home devices can reduce household energy use by adjusting heating automatically, although they also collect detailed data about daily routines.',
  'Health wearable devices track sleep and activity continuously, helping users notice changes early, but raw readings still need professional interpretation.',
  'E-commerce platforms compare prices across many sellers instantly, helping shoppers find better deals while pressuring small local shops that cannot match online prices.',
  'Automated translation lets readers access texts in languages they do not speak, broadening access to knowledge while sometimes flattening subtle cultural nuances.',
  'Educational videos can replay difficult experiments unlimited times for students, yet passive watching alone rarely builds the practical skills of hands-on laboratory work.',
].join(' ');

test('"Technology and Its Impact on Modern Life" produces thinking questions, not plain definitions', async () => {
  const items = [
    {
      type: 'multiple_choice',
      difficulty: 'medium',
      cognitive_level: 'apply',
      topic: 'telemedicine',
      question: 'A patient in a remote village needs a specialist consultation. Which technology-based approach best fits the situation?',
      options: [
        'Video consultations and remote monitoring linking the clinic to distant doctors',
        'Shipping printed medical journals to the village every month for self-diagnosis',
        'Installing factory automation so the clinic produces medicines locally',
        'Requiring the patient to relocate permanently closer to a city hospital',
      ],
      correct_index: 0,
      explanation: 'Telemedicine connects rural patients with doctors through video consultations and remote monitoring, which directly removes the distance barrier. Couriered journals help buy books, not consultations, so that tempting option does not solve this patient\u2019s problem.',
      source_quote: 'Telemedicine uses video consultations and remote monitoring so patients in rural areas can reach doctors without traveling long distances to hospitals.',
    },
    {
      type: 'multiple_choice',
      difficulty: 'medium',
      cognitive_level: 'analyze',
      topic: 'online learning feedback',
      question: 'If an online learning system adapts exercises and gives instant feedback, what outcome is most likely for learners?',
      options: [
        'They can correct mistakes earlier than in traditional classrooms',
        'They no longer need teachers or classmates for any learning',
        'Their grades automatically become perfect in every subject',
        'They spend less time practicing because feedback replaces effort',
      ],
      correct_index: 0,
      explanation: 'Adaptive exercises with immediate feedback help students correct mistakes earlier, which is the benefit the material describes. Losing all need for teachers is tempting but goes beyond what the material claims.',
      source_quote: 'Online learning systems can adapt exercises to each learner pace, giving immediate feedback that helps students correct mistakes earlier than traditional classrooms.',
    },
    {
      type: 'multiple_choice',
      difficulty: 'hard',
      cognitive_level: 'evaluate',
      topic: 'factory automation trade-off',
      question: 'A factory automates repetitive tasks. Which trade-off best reflects the balance described in the material?',
      options: [
        'Faster, more consistent production, but less demand for repetitive manual labor',
        'Slower production with higher costs, but stronger demand for manual workers',
        'Unchanged production speed, with workers keeping exactly the same tasks',
        'Higher consistency, with automation removing every need for skilled workers',
      ],
      correct_index: 0,
      explanation: 'Automation raises speed and consistency while reducing demand for repetitive manual labor and changing needed skills, which is exactly the stated trade-off. The option claiming nothing changes contradicts both halves of that balance.',
      source_quote: 'Automation in factories increases production speed and consistency, but it also reduces demand for repetitive manual labor and changes the skills workers need.',
    },
    {
      type: 'multiple_choice',
      difficulty: 'hard',
      cognitive_level: 'evaluate',
      topic: 'privacy misconception',
      question: 'Which statement about technology and privacy is NOT supported by the material?',
      options: [
        'Personal data from apps can be exposed through breaches',
        'Careful use of technology eliminates every possible privacy risk',
        'Collected data can be misused for targeted advertising',
        'Dependence on digital devices creates new privacy risks',
      ],
      correct_index: 1,
      explanation: 'The material says dependence on devices creates privacy risks through breaches and misuse of collected data, but never claims careful use eliminates every risk. That absolute safety claim is the tempting misreading, and the material does not support it.',
      source_quote: 'Dependence on digital devices creates new privacy risks, because personal data collected by apps can be exposed through breaches or misused for targeted advertising.',
    },
    {
      type: 'multiple_choice',
      difficulty: 'easy',
      cognitive_level: 'analyze',
      topic: 'information access vs overload',
      question: 'How does technology change a learner\u2019s relationship with information, according to the material?',
      options: [
        'Access expands greatly, but judging reliable sources becomes harder',
        'Access shrinks to fewer sources, making reliability easy to judge',
        'Availability stays the same, while study time doubles for everyone',
        'All online sources become equally trustworthy by default',
      ],
      correct_index: 0,
      explanation: 'The material pairs improved access with information overload that makes reliable sources harder to judge. The claim that all sources become equally trustworthy sounds convenient but is not supported anywhere in it.',
      source_quote: 'Technology improves access to information, but information overload makes it harder for learners to judge which sources are reliable and trustworthy.',
    },
  ];

  const result = await generateQuizQuestions(
    { text: TECHNOLOGY_TEXT, language: 'en', requestedCount: 5, questionTypes: ['multiple_choice'] },
    {
      generateBatch: async (args) => {
        assert.match(args.prompt, /QUESTION STYLE: "OPEN-MINDED BUT GROUNDED"/);
        assert.match(args.prompt, /cognitive_level/);
        return batchResult(items.slice(0, args.count) as never);
      },
    }
  );

  assert.equal(result.returnedCount, 5);
  assert.equal(result.droppedCount, 0);
  const definitionPattern = /^(what is (one of|the primary|the main)|define\b)/i;
  for (const q of result.questions) {
    assert.doesNotMatch(q.questionText, definitionPattern, `definition-style stem: ${q.questionText}`);
    assert.equal(q.options.length, 4);
    const lengths = q.options.map((o) => o.length);
    assert.ok(
      Math.max(...lengths) <= 3.5 * Math.min(...lengths),
      `imbalanced options in: ${q.questionText}`
    );
    const absoluteRe = /\b(always|never|everything|nothing)\b/i;
    const correctHasAbsolute = absoluteRe.test(q.correctAnswer);
    if (!correctHasAbsolute) {
      assert.ok(
        q.options.every((o) => o === q.correctAnswer || !absoluteRe.test(o)),
        `absolute giveaway in wrong options: ${q.questionText}`
      );
    }
  }
  assert.ok(result.questions.some((q) => /remote village|specialist consultation/i.test(q.questionText)));
});

// ---------------------------------------------------------------------------
// Reviewer second pass
// ---------------------------------------------------------------------------

test('reviewer pass regenerates only flagged questions (max 1 round); off by default', async () => {
  const text = makeText(240);
  const definitionItem = {
    ...fakeMc(text, 0),
    cognitive_level: 'understand',
    question: 'What is the main function of chloroplasts in the photosynthesis process in plant cells?',
  };
  const scenarioItem = {
    ...fakeMc(text, 1),
    cognitive_level: 'apply',
    question: 'A farmer shades young seedlings during a heatwave. Which outcome is most likely based on the material?',
  };
  const compareItem = {
    ...fakeMc(text, 2),
    cognitive_level: 'analyze',
    question: 'How do the light dependent reactions differ from the Calvin cycle in what they produce?',
  };
  const replacementItem = {
    ...fakeMc(text, 40),
    cognitive_level: 'analyze',
    question: 'A student removes carbon dioxide from a sealed plant chamber. Which outcome is most likely?',
  };

  let generationCalls = 0;
  const makeDeps = (reviewSpy: { calls: number }) => ({
    generateBatch: async (args: QuizBatchArgs) => {
      generationCalls += 1;
      if (generationCalls === 1) return batchResult([definitionItem as never, scenarioItem as never, compareItem as never]);
      return batchResult(Array.from({ length: args.count }, (_, i) => ({ ...replacementItem, question: replacementItem.question + ` (variant ${i})` }) as never));
    },
    reviewBatch: async (args: { prompt: string }) => {
      reviewSpy.calls += 1;
      assert.match(args.prompt, /recall-only/);
      return {
        output: { flagged: [{ index: 1, reason: 'recall-only definition question' }] },
        model: 'fake:reviewer',
      };
    },
  });

  // Flag off (default): reviewer never runs, definition question is kept.
  const offSpy = { calls: 0 };
  generationCalls = 0;
  const off = await generateQuizQuestions(
    { text, language: 'en', requestedCount: 3 },
    makeDeps(offSpy)
  );
  assert.equal(offSpy.calls, 0);
  assert.equal(off.returnedCount, 3);
  assert.match(off.questions[0].questionText, /main function of chloroplasts/);

  // Flag on: flagged question replaced, others untouched, count preserved.
  const onSpy = { calls: 0 };
  generationCalls = 0;
  const on = await generateQuizQuestions(
    { text, language: 'en', requestedCount: 3, reviewPass: true },
    makeDeps(onSpy)
  );
  assert.equal(onSpy.calls, 1);
  assert.equal(on.returnedCount, 3);
  assert.doesNotMatch(on.questions[0].questionText, /main function of chloroplasts/);
  assert.match(on.questions[0].questionText, /removes carbon dioxide/);
  assert.match(on.questions[1].questionText, /shades young seedlings/);
  assert.ok(on.modelsUsed.includes('fake:reviewer'));
});
