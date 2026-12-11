import test from 'node:test';
import assert from 'node:assert/strict';
import { claimOtpAttempt, type OtpClaimClient } from './otp-claim.ts';

/** In-memory stand-in implementing the same conditional-update semantics as the SQL function. */
function fakeOtpStore(maxAttempts: number) {
  const state = { attempts: 0, used: false, calls: [] as [string, Record<string, unknown>][] };
  const client: OtpClaimClient = {
    async rpc(fn, args) {
      state.calls.push([fn, args]);
      if (state.used || state.attempts >= maxAttempts) {
        return { data: false, error: null };
      }
      state.attempts += 1;
      if (state.attempts >= maxAttempts) state.used = true;
      return { data: true, error: null };
    },
  };
  return { state, client };
}

test('claimOtpAttempt delegates to the claim_otp_attempt RPC with the row id', async () => {
  const { state, client } = fakeOtpStore(5);
  assert.equal(await claimOtpAttempt(client, 'otp-1'), true);
  assert.deepEqual(state.calls, [['claim_otp_attempt', { p_id: 'otp-1' }]]);
  assert.equal(state.attempts, 1);
});

test('parallel claims never exceed the attempt budget', async () => {
  const { state, client } = fakeOtpStore(5);
  const results = await Promise.all(
    Array.from({ length: 20 }, () => claimOtpAttempt(client, 'otp-1')),
  );
  assert.equal(results.filter(Boolean).length, 5);
  assert.equal(state.attempts, 5);
  assert.equal(state.used, true);
});

test('claimOtpAttempt propagates RPC errors', async () => {
  const client: OtpClaimClient = {
    async rpc() {
      return { data: null, error: { message: 'function claim_otp_attempt(uuid) does not exist' } };
    },
  };
  await assert.rejects(() => claimOtpAttempt(client, 'otp-1'), /does not exist/);
});
