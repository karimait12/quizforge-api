import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UsageLimitError,
  finalizeGenerationCredit,
  maybeNotifyCreditsLow,
  refundGenerationCredit,
  reserveGenerationCredit,
  type CreditRpcClient,
} from './usage.ts';

type RpcReply = { data: unknown; error: { message: string; code?: string } | null };

function fakeClient(handler: (fn: string, args: Record<string, unknown>) => RpcReply) {
  const calls: [string, Record<string, unknown>][] = [];
  const client: CreditRpcClient = {
    async rpc(fn, args) {
      calls.push([fn, args]);
      return handler(fn, args);
    },
  };
  return { calls, client };
}

test('reserveGenerationCredit returns the reservation id from the RPC', async () => {
  const { calls, client } = fakeClient(() => ({ data: 'charge-123', error: null }));
  const id = await reserveGenerationCredit('user-1', 'key-abc', client);
  assert.equal(id, 'charge-123');
  assert.deepEqual(calls, [
    ['reserve_generation_credit', { p_user_id: 'user-1', p_charge_key: 'key-abc' }],
  ]);
});

test('reserveGenerationCredit accepts an object-shaped RPC result', async () => {
  const { client } = fakeClient(() => ({ data: { id: 'charge-9' }, error: null }));
  assert.equal(await reserveGenerationCredit('user-1', 'key-x', client), 'charge-9');
});

test('reserveGenerationCredit maps USAGE_LIMIT_REACHED to UsageLimitError', async () => {
  const { client } = fakeClient(() => ({
    data: null,
    error: { message: 'USAGE_LIMIT_REACHED', code: 'P0001' },
  }));
  await assert.rejects(() => reserveGenerationCredit('user-1', 'key-abc', client), UsageLimitError);
});

test('finalizeGenerationCredit binds the quiz and returns the RPC boolean', async () => {
  const { calls, client } = fakeClient(() => ({ data: true, error: null }));
  assert.equal(await finalizeGenerationCredit('charge-1', 'quiz-1', client), true);
  assert.deepEqual(calls, [
    ['finalize_generation_credit', { p_charge_id: 'charge-1', p_quiz_id: 'quiz-1' }],
  ]);
});

test('refundGenerationCredit returns false (no throw) when already finalized', async () => {
  const { client } = fakeClient(() => ({ data: false, error: null }));
  assert.equal(await refundGenerationCredit('charge-1', client), false);
});

test('refundGenerationCredit swallows RPC errors and returns false', async () => {
  const { client } = fakeClient(() => ({ data: null, error: { message: 'boom' } }));
  assert.equal(await refundGenerationCredit('charge-1', client), false);
});

/** Fake client whose maybeSingle() answers from a queue (usage_credits lookups). */
function fakeUsageClient(maybeSingleResults: unknown[]) {
  const queue = [...maybeSingleResults];
  class Builder {
    select() { return this; }
    eq() { return this; }
    lt() { return this; }
    limit() { return this; }
    async maybeSingle() {
      return { data: queue.shift() ?? null, error: null };
    }
  }
  const client = {
    from: () => new Builder(),
    rpc: async () => ({ data: 'charge-1', error: null }),
  };
  return client;
}

test('maybeNotifyCreditsLow schedules credits_low when few remain', async () => {
  const client = fakeUsageClient([{ used_count: 9, monthly_limit: 10 }]);
  const scheduled: (() => Promise<unknown>)[] = [];
  const sent: [string, string, unknown][] = [];
  await maybeNotifyCreditsLow('user-1', {
    client: client as unknown as CreditRpcClient,
    schedule: (task) => { scheduled.push(task); },
    sendAutomation: async (key, userId, context) => { sent.push([key, userId, context]); },
  });
  assert.equal(scheduled.length, 1);
  await scheduled[0]();
  assert.deepEqual(sent, [['credits_low', 'user-1', { credits: 1 }]]);
});

test('maybeNotifyCreditsLow stays silent with plenty remaining', async () => {
  const client = fakeUsageClient([{ used_count: 2, monthly_limit: 10 }]);
  const scheduled: (() => Promise<unknown>)[] = [];
  await maybeNotifyCreditsLow('user-1', {
    client: client as unknown as CreditRpcClient,
    schedule: (task) => { scheduled.push(task); },
    sendAutomation: async () => undefined,
  });
  assert.equal(scheduled.length, 0);
});

test('first reserve of a new period schedules credits_renewed for returning users', async () => {
  // maybeSingle queue: current-period check -> null, prior-period check -> row.
  const client = fakeUsageClient([null, { period_start: '2026-11-01T00:00:00.000Z' }]);
  const scheduled: (() => Promise<unknown>)[] = [];
  const sent: [string, string, unknown][] = [];
  const id = await reserveGenerationCredit('user-1', 'key-new-month', client as unknown as CreditRpcClient, {
    schedule: (task) => { scheduled.push(task); },
    sendAutomation: async (key, userId, context) => { sent.push([key, userId, context]); },
  });
  assert.equal(id, 'charge-1');
  assert.equal(scheduled.length, 1);
  await scheduled[0]();
  assert.deepEqual(sent, [['credits_renewed', 'user-1', {}]]);
});
