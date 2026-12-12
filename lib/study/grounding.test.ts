import test from 'node:test';
import assert from 'node:assert/strict';
import { isSourceReferenceSupported, resolveSourceReference, sampleSourceText, supportedItems } from './grounding.ts';

test('source references must be exact quotes from the active source', () => {
  const activeSource = 'Mitochondria convert energy from nutrients into ATP during cellular respiration.';
  assert.equal(
    isSourceReferenceSupported(activeSource, 'Mitochondria convert energy from nutrients into ATP'),
    true
  );
  assert.equal(
    isSourceReferenceSupported(activeSource, 'Chloroplasts convert sunlight into glucose'),
    false
  );
  assert.equal(isSourceReferenceSupported(activeSource, 'ATP'), false);

  const items = supportedItems(
    [
      { sourceReference: 'Mitochondria convert energy from nutrients into ATP' },
      { sourceReference: 'Chloroplasts convert sunlight into glucose' },
    ],
    activeSource
  );
  assert.equal(items.length, 1);
});

test('excerpt labels and ellipses are tolerated when every quoted passage is grounded', () => {
  const source =
    'Understanding someone from another culture can be hard because we judge their behavior as strange. ' +
    'Tolerance and generosity are deeply rooted values in Moroccan culture.';
  const reference =
    '[1]Understanding someone from another culture can be hard... [4]...tolerance, gen';
  assert.equal(isSourceReferenceSupported(source, reference), true);

  assert.equal(
    isSourceReferenceSupported(source, '[Source excerpt 1] Tolerance and generosity are deeply rooted values'),
    true
  );

  // A long invented passage must still be rejected.
  assert.equal(
    isSourceReferenceSupported(
      source,
      'Understanding someone from another culture can be hard ... This sentence was invented entirely by the model'
    ),
    false
  );

  // Short truncation-only references are still rejected.
  assert.equal(isSourceReferenceSupported(source, '[1]... tolerance, gen'), false);
});

test('lightly paraphrased quotes resolve to a verbatim source sentence', () => {
  const source =
    'Mitochondria convert nutrients into ATP during cellular respiration in every cell. ' +
    'Chloroplasts convert sunlight into glucose during photosynthesis in plants.';

  assert.equal(
    resolveSourceReference(source, 'Mitochondria transform nutrients to ATP in cellular respiration'),
    'Mitochondria convert nutrients into ATP during cellular respiration in every cell.'
  );
  assert.equal(
    resolveSourceReference(source, 'Mitochondria convert energy from nutrients into ATP'),
    'Mitochondria convert nutrients into ATP during cellular respiration in every cell.'
  );
  assert.equal(resolveSourceReference(source, 'The moon is made of cheese'), null);
});

test('large-source sampling includes distributed excerpts within the prompt budget', () => {
  const source = Array.from({ length: 10_000 }, (_, index) => `paragraph-${index} contains source facts.`).join('\n');
  const sample = sampleSourceText(source);

  assert.ok(sample.length <= 16_000);
  assert.ok(sample.includes('paragraph-0'));
  assert.match(sample, /paragraph-5\d{3}/);
  assert.ok(sample.includes('paragraph-9999'));
});
