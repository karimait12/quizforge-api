import test from 'node:test';
import assert from 'node:assert/strict';
import { runAutomation, WELCOME_TITLE, type AutomationClient } from './automations.ts';
import type { NotificationPreferences } from './notification-preferences.ts';

const NOW_MS = Date.parse('2026-12-09T12:00:00Z'); // 13:00 in Africa/Casablanca (UTC+1)

function makePrefs(overrides: Partial<NotificationPreferences> = {}): NotificationPreferences {
  return {
    user_id: 'user-1',
    push_enabled: true,
    in_app_enabled: true,
    email_enabled: true,
    sms_enabled: false,
    categories: { learning: true, promotions: true, achievements: true, security: true, system: true },
    promotional_enabled: true,
    learning_reminders: true,
    reminder_frequency: 'daily',
    quiet_hours_start: null,
    quiet_hours_end: null,
    language: 'en',
    updated_at: new Date(NOW_MS).toISOString(),
    ...overrides,
  };
}

type FakeDb = {
  automation: { enabled: boolean; config: Record<string, unknown> } | null;
  profile: { preferred_language: string; timezone: string };
  prefs: NotificationPreferences;
  tokens: { token: string }[];
  claims: Map<string, number>;
  rpcCalls: string[];
  pushCalls: { tokens: string[]; title: string; body: string }[];
  inAppCalls: number;
  deliveries: Record<string, unknown>[];
  nowMs: number;
};

function fakeClient(db: FakeDb): AutomationClient {
  class Builder {
    constructor(private table: string) {}
    select() { return this; }
    eq() { return this; }
    gte() { return this; }
    limit() { return this; }
    delete() { return this; }
    in() { return Promise.resolve({ error: null }); }
    async maybeSingle() {
      if (this.table === 'notification_automations') return { data: db.automation, error: null };
      if (this.table === 'profiles') return { data: db.profile, error: null };
      return { data: null, error: null };
    }
    async insert(rows: Record<string, unknown> | Record<string, unknown>[]) {
      if (this.table === 'notification_deliveries') {
        db.deliveries.push(...(Array.isArray(rows) ? rows : [rows]));
      }
      return { error: null };
    }
    then(resolve: (value: { data: unknown; error: null }) => unknown) {
      return Promise.resolve({ data: db.tokens, error: null }).then(resolve);
    }
  }
  return {
    from: (table: string) => new Builder(table),
    async rpc(fn: string, args: Record<string, unknown>) {
      db.rpcCalls.push(fn);
      if (fn === 'claim_automation_send') {
        const key = String(args.p_key);
        const cooldownSeconds = Number(args.p_cooldown_seconds);
        const windowStartMs = Date.parse(String(args.p_window_start));
        const lastForKey = db.claims.get(key);
        if (lastForKey !== undefined && lastForKey >= db.nowMs - cooldownSeconds * 1000) {
          return { data: 'cooldown', error: null };
        }
        for (const sentAt of db.claims.values()) {
          if (sentAt >= windowStartMs) return { data: 'daily_cap', error: null };
        }
        db.claims.set(key, db.nowMs);
        return { data: 'claimed', error: null };
      }
      if (fn === 'release_automation_send') {
        db.claims.delete(String(args.p_key));
        return { data: true, error: null };
      }
      return { data: null, error: null };
    },
  } as unknown as AutomationClient;
}

function fakeSendPush(db: FakeDb, ok = true) {
  return async (tokens: string[], title: string, body: string) => {
    db.pushCalls.push({ tokens, title, body });
    return {
      tickets: tokens.map(() => ({ status: ok ? ('ok' as const) : ('error' as const), id: 'ticket-1' })),
      errors: [],
      sentTokens: ok ? tokens : [],
      invalidTokens: [],
      ok,
    };
  };
}

function baseDb(overrides: Partial<FakeDb> = {}): FakeDb {
  return {
    automation: { enabled: true, config: {} },
    profile: { preferred_language: 'en', timezone: 'Africa/Casablanca' },
    prefs: makePrefs(),
    tokens: [{ token: 'ExponentPushToken[abc]' }],
    claims: new Map(),
    rpcCalls: [],
    pushCalls: [],
    inAppCalls: 0,
    deliveries: [],
    nowMs: NOW_MS,
    ...overrides,
  };
}

function deps(db: FakeDb, extra: Record<string, unknown> = {}) {
  return {
    client: fakeClient(db),
    sendPush: fakeSendPush(db),
    createInApp: async () => { db.inAppCalls += 1; return { inserted: 1 }; },
    loadPreferences: async () => db.prefs,
    loadProfile: async () => db.profile,
    now: new Date(db.nowMs),
    ...extra,
  };
}

test('disabled automation skips without claiming or sending', async () => {
  const db = baseDb({ automation: { enabled: false, config: {} } });
  const result = await runAutomation('welcome', 'user-1', {}, deps(db, { pushOnly: true }));
  assert.deepEqual(result, { skipped: true, reason: 'disabled' });
  assert.equal(db.pushCalls.length, 0);
  assert.equal(db.rpcCalls.length, 0);
});

test('first welcome push sends exactly once; second attempt is cooldown-skipped', async () => {
  const db = baseDb();
  const options = deps(db, { pushOnly: true });
  const first = await runAutomation('welcome', 'user-1', {}, options);
  assert.deepEqual(first, { sent: true });
  assert.equal(db.pushCalls.length, 1);
  assert.equal(db.pushCalls[0].title, WELCOME_TITLE);
  assert.equal(db.inAppCalls, 0);
  assert.ok(db.deliveries.some((d) => d.channel === 'push' && d.status === 'sent'));

  const second = await runAutomation('welcome', 'user-1', {}, options);
  assert.deepEqual(second, { skipped: true, reason: 'cooldown' });
  assert.equal(db.pushCalls.length, 1);
});

test('global daily cap blocks a second automation the same local day', async () => {
  const db = baseDb();
  db.claims.set('welcome', db.nowMs - 3600_000); // sent an hour ago (same Casablanca day)
  const result = await runAutomation('daily_study_reminder', 'user-1', {}, deps(db, { pushOnly: true }));
  assert.deepEqual(result, { skipped: true, reason: 'daily_cap' });
  assert.equal(db.pushCalls.length, 0);
});

test('per-type cooldown blocks a repeat within the cooldown window', async () => {
  const db = baseDb();
  db.claims.set('daily_study_reminder', db.nowMs - 1000); // 1s ago, cooldown is 20h
  const result = await runAutomation('daily_study_reminder', 'user-1', {}, deps(db, { pushOnly: true }));
  assert.deepEqual(result, { skipped: true, reason: 'cooldown' });
  assert.equal(db.pushCalls.length, 0);
});

test('quiet hours are evaluated in the user timezone', async () => {
  // 21:30 UTC = 22:30 Africa/Casablanca -> inside 22:00-07:00 quiet window.
  const db = baseDb({
    nowMs: Date.parse('2026-12-09T21:30:00Z'),
    prefs: makePrefs({ quiet_hours_start: '22:00', quiet_hours_end: '07:00' }),
  });
  const result = await runAutomation('daily_study_reminder', 'user-1', {}, deps(db, { pushOnly: true }));
  assert.deepEqual(result, { skipped: true, reason: 'quiet_hours' });
  assert.equal(db.rpcCalls.filter((fn) => fn === 'claim_automation_send').length, 0);
  assert.equal(db.pushCalls.length, 0);
});

test('concurrent runs send exactly once (atomic claim)', async () => {
  const db = baseDb();
  const results = await Promise.all(
    Array.from({ length: 8 }, () =>
      runAutomation('daily_study_reminder', 'user-1', {}, deps(db, { pushOnly: true })),
    ),
  );
  assert.equal(results.filter((r) => 'sent' in r && r.sent).length, 1);
  assert.equal(db.pushCalls.length, 1);
});

test('no token releases the claim and skips', async () => {
  const db = baseDb({ tokens: [] });
  const result = await runAutomation('daily_study_reminder', 'user-1', {}, deps(db, { pushOnly: true }));
  assert.deepEqual(result, { skipped: true, reason: 'no_token' });
  assert.equal(db.pushCalls.length, 0);
  assert.ok(db.rpcCalls.includes('release_automation_send'));
  assert.equal(db.claims.size, 0);
});

test('push rejection releases the claim for a later retry', async () => {
  const db = baseDb();
  const result = await runAutomation('welcome', 'user-1', {}, {
    ...deps(db, { pushOnly: true }),
    sendPush: fakeSendPush(db, false),
  });
  assert.deepEqual(result, { skipped: true, reason: 'push_failed' });
  assert.equal(db.claims.size, 0);
});

test('Expo error ticket with ok=true still releases the claim (live-test regression)', async () => {
  const db = baseDb();
  const result = await runAutomation('welcome', 'user-1', {}, {
    ...deps(db, { pushOnly: true }),
    sendPush: async (tokens: string[]) => ({
      // Expo accepted the request (ok=true) but rejected the token itself.
      tickets: tokens.map(() => ({ status: 'error' as const, message: 'invalid token' })),
      errors: [],
      sentTokens: [],
      invalidTokens: [],
      ok: true,
    }),
  });
  assert.deepEqual(result, { skipped: true, reason: 'push_failed' });
  assert.equal(db.claims.size, 0);
});

test('localized copy is used for push titles', async () => {
  const db = baseDb({ prefs: makePrefs({ language: 'ar' }) });
  const result = await runAutomation('daily_study_reminder', 'user-1', {}, deps(db, { pushOnly: true }));
  assert.deepEqual(result, { sent: true });
  assert.equal(db.pushCalls[0].title, 'وقت المذاكرة');
});
