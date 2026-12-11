import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRateLimit, type RateLimitClient } from './rate-limit.ts';

function fakeClient(behavior: () => { data: unknown; error: { message: string } | null }) {
  const calls: [string, Record<string, unknown>][] = [];
  const client: RateLimitClient = {
    async rpc(fn, args) {
      calls.push([fn, args]);
      return behavior();
    },
  };
  return { calls, client };
}

test('checkRateLimit passes bucket parameters to the RPC', async () => {
  const { calls, client } = fakeClient(() => ({ data: true, error: null }));
  assert.equal(await checkRateLimit('user-1', 'tutor', 30, 3600, client), true);
  assert.deepEqual(calls, [
    [
      'hit_rate_limit',
      { p_user_id: 'user-1', p_bucket: 'tutor', p_limit: 30, p_window_seconds: 3600 },
    ],
  ]);
});

test('checkRateLimit denies when the RPC reports the limit reached', async () => {
  const { client } = fakeClient(() => ({ data: false, error: null }));
  assert.equal(await checkRateLimit('user-1', 'tutor', 30, 3600, client), false);
});

test('checkRateLimit fails open on RPC errors', async () => {
  const { client } = fakeClient(() => ({ data: null, error: { message: 'function missing' } }));
  assert.equal(await checkRateLimit('user-1', 'tutor', 30, 3600, client), true);
});
