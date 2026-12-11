import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTubePlayerResponse, parseYouTubeTranscript } from './youtube.ts';

test('player response extraction preserves title and caption tracks', () => {
  const player = {
    videoDetails: { title: 'Cellular respiration' },
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=example', languageCode: 'en' }],
      },
    },
  };
  const html = `<script>ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`;

  assert.deepEqual(parseYouTubePlayerResponse(html), player);
});

test('YouTube transcript parser handles JSON caption events and XML entities', () => {
  assert.equal(
    parseYouTubeTranscript(JSON.stringify({
      events: [{ segs: [{ utf8: 'ATP ' }, { utf8: 'is produced.' }] }],
    })),
    'ATP is produced.'
  );
  assert.equal(
    parseYouTubeTranscript('<transcript><text start="0">Energy &amp; ATP</text></transcript>'),
    'Energy & ATP'
  );
});
