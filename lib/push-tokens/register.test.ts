import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPushTokenForUser } from './register.ts';

type FakeDb = {
  existing: { token: string }[];
  upsertError: { message: string } | null;
  upserted: Record<string, unknown> | null;
  tzUpdated: Record<string, unknown> | null;
};

function fakeClient(db: FakeDb) {
  class Builder {
    private mode: 'select' | 'upsert' | 'update' = 'select';
    select() { this.mode = 'select'; return this; }
    eq() { return this; }
    upsert(row: Record<string, unknown>) {
      this.mode = 'upsert';
      db.upserted = row;
      return this;
    }
    update(row: Record<string, unknown>) {
      this.mode = 'update';
      db.tzUpdated = row;
      return this;
    }
    then(resolve: (value: { data: unknown; error: unknown }) => unknown) {
      const reply =
        this.mode === 'select'
          ? { data: db.existing, error: null }
          : { data: null, error: db.upsertError };
      return Promise.resolve(reply).then(resolve);
    }
  }
  return { from: () => new Builder() };
}

const params = { userId: 'user-1', token: 'ExponentPushToken[new]', platform: 'android', provider: 'expo' };

test('first token triggers the welcome exactly once', async () => {
  const db: FakeDb = { existing: [], upsertError: null, upserted: null, tzUpdated: null };
  const welcomeCalls: string[] = [];
  const result = await registerPushTokenForUser(params, {
    client: fakeClient(db),
    sendWelcome: async (userId) => { welcomeCalls.push(userId); },
  });
  assert.deepEqual(result, { ok: true, firstToken: true });
  assert.deepEqual(welcomeCalls, ['user-1']);
  assert.equal(db.upserted?.user_id, 'user-1');
  assert.equal(db.upserted?.token, 'ExponentPushToken[new]');
});

test('second token does not trigger the welcome again', async () => {
  const db: FakeDb = { existing: [{ token: 'ExponentPushToken[old]' }], upsertError: null, upserted: null, tzUpdated: null };
  const welcomeCalls: string[] = [];
  const result = await registerPushTokenForUser(params, {
    client: fakeClient(db),
    sendWelcome: async (userId) => { welcomeCalls.push(userId); },
  });
  assert.deepEqual(result, { ok: true, firstToken: false });
  assert.equal(welcomeCalls.length, 0);
});

test('welcome failure never breaks token registration', async () => {
  const db: FakeDb = { existing: [], upsertError: null, upserted: null, tzUpdated: null };
  const result = await registerPushTokenForUser(params, {
    client: fakeClient(db),
    sendWelcome: async () => { throw new Error('push provider down'); },
  });
  assert.deepEqual(result, { ok: true, firstToken: true });
});

test('device timezone is persisted to the profile on registration', async () => {
  const db: FakeDb = { existing: [], upsertError: null, upserted: null, tzUpdated: null };
  const result = await registerPushTokenForUser(
    { ...params, timezone: 'Europe/Paris' },
    { client: fakeClient(db), sendWelcome: async () => undefined },
  );
  assert.deepEqual(result, { ok: true, firstToken: true });
  assert.deepEqual(db.tzUpdated, { timezone: 'Europe/Paris' });
});

test('upsert failure is reported and welcome is not attempted', async () => {
  const db: FakeDb = { existing: [], upsertError: { message: 'db down' }, upserted: null, tzUpdated: null };
  const welcomeCalls: string[] = [];
  const result = await registerPushTokenForUser(params, {
    client: fakeClient(db),
    sendWelcome: async (userId) => { welcomeCalls.push(userId); },
  });
  assert.deepEqual(result, { ok: false, error: 'db down' });
  assert.equal(welcomeCalls.length, 0);
});
