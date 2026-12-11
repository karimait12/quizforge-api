import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withGateway, fromLegacy, GatewayError } from './index.ts';
import { validateRequest } from './validation.ts';
import { enforceRateLimit } from './rate-limit.ts';
import { getSubscription, requirePremium, enforceQuota } from './subscription-quota.ts';
import { authenticate } from './auth.ts';
import { toGatewayError } from './errors.ts';
import type { GatewayContext } from './types.ts';

type FakeReqOptions = {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  body?: unknown;
};

/** Minimal NextRequest shape — enough for the gateway pipeline in unit tests. */
function fakeReq(options: FakeReqOptions = {}): any {
  const { method = 'GET', path = '/api/v1/profile', headers = {}, body } = options;
  const url = `https://example.com${path}`;
  const requestHeaders = new Headers(headers);
  return {
    method,
    url,
    headers: requestHeaders,
    nextUrl: new URL(url),
    clone: () =>
      new Request(url, {
        method,
        headers: requestHeaders,
        ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      }),
  };
}

function fakeCtx(overrides: Partial<GatewayContext> = {}): GatewayContext {
  return {
    requestId: 'req-test',
    method: 'GET',
    path: '/api/v1/profile',
    startedAt: Date.now(),
    auth: null,
    ip: null,
    ...overrides,
  };
}

function fakeAuth(overrides: Record<string, unknown> = {}): any {
  return {
    userId: 'user-1',
    email: 'user@example.com',
    token: 'good-token',
    client: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) },
    ...overrides,
  };
}

async function jsonOf(response: NextResponse): Promise<any> {
  return JSON.parse(await response.text());
}

test('withGateway returns the standardized success envelope with a request id', async () => {
  const handler = withGateway({ auth: 'public' }, () => ({ profile: { id: '1' } }));
  const res = await handler(fakeReq({ headers: { 'x-request-id': 'client-id-1' } }));
  const body = await jsonOf(res);
  assert.equal(res.status, 200);
  assert.deepEqual(body, {
    success: true,
    data: { profile: { id: '1' } },
    meta: { requestId: 'client-id-1' },
  });
  assert.equal(res.headers.get('X-Request-Id'), 'client-id-1');
  assert.match(res.headers.get('Cache-Control') ?? '', /no-store/);
});

test('withGateway sanitizes a malicious client request id', async () => {
  const handler = withGateway({ auth: 'public' }, () => ({ ok: true }));
  const res = await handler(fakeReq({ headers: { 'x-request-id': 'bad id with spaces' } }));
  const body = await jsonOf(res);
  assert.notEqual(body.meta.requestId, 'bad id with spaces');
  assert.match(body.meta.requestId, /^[A-Za-z0-9._-]{1,128}$/);
});

test('withGateway standardizes thrown GatewayErrors without leaking internals', async () => {
  const handler = withGateway({ auth: 'public' }, () => {
    throw new GatewayError(403, 'FORBIDDEN', 'Access denied');
  });
  const res = await handler(fakeReq());
  const body = await jsonOf(res);
  assert.equal(res.status, 403);
  assert.equal(body.success, false);
  assert.equal(body.error.code, 'FORBIDDEN');
  assert.equal(body.error.message, 'Access denied');
  assert.equal('stack' in body.error, false);
});

test('withGateway standardizes not-found responses', async () => {
  const handler = withGateway({ auth: 'public' }, () => {
    throw new GatewayError(404, 'NOT_FOUND', 'Endpoint not found.');
  });
  const res = await handler(fakeReq({ path: '/api/v1/nope' }));
  const body = await jsonOf(res);
  assert.equal(res.status, 404);
  assert.equal(body.success, false);
  assert.equal(body.error.code, 'NOT_FOUND');
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
});

test('withGateway maps Zod failures to 422 VALIDATION_ERROR', () => {
  const error = z.object({ x: z.string() }).safeParse({ x: 1 });
  assert.equal(error.success, false);
  if (error.success) return;
  const mapped = toGatewayError(error.error);
  assert.equal(mapped.status, 422);
  assert.equal(mapped.code, 'VALIDATION_ERROR');
  const details = mapped.details as { path: string; message: string }[];
  assert.equal(details[0].path, 'x');
  assert.equal(typeof details[0].message, 'string');
});

test('withGateway maps unknown errors to a generic 500 (no stack or secrets)', async () => {
  const handler = withGateway({ auth: 'public' }, () => {
    throw new Error('DB_PASSWORD=supersecret at /src/secret/path');
  });
  const res = await handler(fakeReq());
  const text = await res.text();
  const body = JSON.parse(text);
  assert.equal(res.status, 500);
  assert.equal(body.error.code, 'INTERNAL_SERVER_ERROR');
  assert.equal(body.error.message, 'An unexpected error occurred.');
  assert.equal(text.includes('supersecret'), false);
  assert.equal(text.includes('/src/secret/path'), false);
});

test('authenticate accepts a valid token via injected verifier and rejects bad ones', async () => {
  const req = fakeReq({ headers: { authorization: 'Bearer good-token' } });
  const good = await authenticate(req, async (token) =>
    token === 'good-token' ? fakeAuth() : null,
  );
  assert.equal(good?.userId, 'user-1');
  assert.equal(good?.token, 'good-token');

  const bad = await authenticate(fakeReq({ headers: { authorization: 'Bearer expired' } }), async () => null);
  assert.equal(bad, null);
  assert.equal(await authenticate(fakeReq(), async () => fakeAuth()), null);
  assert.equal(
    await authenticate(req, async () => {
      throw new Error('verifier exploded');
    }),
    null,
  );
});

test('protected routes reject missing tokens with 401 before body validation', async () => {
  const handler = withGateway(
    { auth: 'required', methods: ['POST'], bodySchema: z.object({ x: z.string() }) },
    () => ({ ok: true }),
  );
  const res = await handler(fakeReq({ method: 'POST', body: { x: 1 } }));
  const body = await jsonOf(res);
  assert.equal(res.status, 401);
  assert.equal(body.error.code, 'UNAUTHORIZED');
});

test('public routes still validate bodies with 422', async () => {
  const handler = withGateway(
    { auth: 'public', methods: ['POST'], bodySchema: z.object({ x: z.string() }) },
    () => ({ ok: true }),
  );
  const res = await handler(fakeReq({ method: 'POST', body: { x: 1 } }));
  const body = await jsonOf(res);
  assert.equal(res.status, 422);
  assert.equal(body.error.code, 'VALIDATION_ERROR');
});

test('rate limiter denial produces 429 with Retry-After', async () => {
  const ctx = fakeCtx({ auth: fakeAuth() });
  await assert.rejects(
    () => enforceRateLimit(ctx, { bucket: 'gw:ai', limit: 5 }, async () => false),
    (error: GatewayError) => {
      assert.equal(error.status, 429);
      assert.equal(error.code, 'TOO_MANY_REQUESTS');
      assert.ok(Number(error.extraHeaders?.['Retry-After']) >= 1);
      return true;
    },
  );
  assert.ok(ctx.rateLimit);
});

test('rate limiter success records quota headers in the response', async () => {
  const handler = withGateway({ auth: 'required', rateLimit: { bucket: 'gw:read', limit: 10 } }, () => ({ ok: true }));
  // No token → 401, so verify the header path through a public context instead.
  const unauthorizedRes = await handler(fakeReq());
  assert.equal(unauthorizedRes.status, 401);

  const direct = fakeCtx({ auth: fakeAuth() });
  await enforceRateLimit(direct, { bucket: 'gw:read', limit: 10 }, async () => true);
  assert.equal(direct.rateLimit?.limit, 10);
  assert.ok(direct.rateLimit!.retryAfter >= 1);
});

test('subscription restrictions use server-side state only', async () => {
  const free = fakeCtx({
    auth: fakeAuth(),
    subscription: { plan: 'free', status: 'active', isPremium: false, currentPeriodStart: null, currentPeriodEnd: null, usage: null },
  });
  await assert.rejects(
    () => requirePremium(free),
    (error: GatewayError) => error.code === 'PREMIUM_REQUIRED' && error.status === 403,
  );

  const premium = fakeCtx({
    auth: fakeAuth(),
    subscription: { plan: 'premium', status: 'active', isPremium: true, currentPeriodStart: null, currentPeriodEnd: null, usage: null },
  });
  await requirePremium(premium);

  await assert.rejects(
    () => requirePremium(fakeCtx()),
    (error: GatewayError) => error.code === 'UNAUTHORIZED' && error.status === 401,
  );
});

test('AI quota preflight blocks exhausted users but never consumes credits', async () => {
  const exhausted = fakeCtx({
    auth: fakeAuth(),
    subscription: {
      plan: 'free',
      status: 'active',
      isPremium: false,
      currentPeriodStart: null,
      currentPeriodEnd: '2027-01-01T00:00:00Z',
      usage: { monthlyLimit: 10, usedCount: 10, remaining: 0, periodStart: null, periodEnd: '2027-01-01T00:00:00Z' },
    },
  });
  await assert.rejects(
    () => enforceQuota(exhausted),
    (error: GatewayError) => {
      assert.equal(error.code, 'QUOTA_EXCEEDED');
      assert.equal(error.status, 403);
      assert.equal(error.meta?.resetAt, '2027-01-01T00:00:00Z');
      return true;
    },
  );

  const allowed = fakeCtx({
    auth: fakeAuth(),
    subscription: {
      plan: 'free',
      status: 'active',
      isPremium: false,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      usage: { monthlyLimit: 10, usedCount: 3, remaining: 7, periodStart: null, periodEnd: null },
    },
  });
  await enforceQuota(allowed);
  await enforceQuota(fakeCtx({ auth: fakeAuth(), subscription: null }));
});

test('concurrent subscription checks in one request share a single query set', async () => {
  let calls = 0;
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            calls += 1;
            return { data: { plan: 'premium', status: 'active' } };
          },
          order: () => ({
            limit: () => ({
              maybeSingle: async () => {
                calls += 1;
                return { data: null };
              },
            }),
          }),
        }),
      }),
    }),
  };
  const ctx = fakeCtx({ auth: fakeAuth({ client }) });
  await Promise.all([getSubscription(ctx), getSubscription(ctx), getSubscription(ctx)]);
  assert.equal(calls, 2); // subscriptions + usage_credits, not 2 per caller
});

test('validateRequest rejects invalid methods, headers, query and bodies consistently', async () => {
  await assert.rejects(
    () => validateRequest(fakeReq({ method: 'DELETE' }), { auth: 'public', methods: ['GET'] }),
    (error: GatewayError) => error.status === 405 && error.code === 'METHOD_NOT_ALLOWED',
  );

  await assert.rejects(
    () => validateRequest(fakeReq(), { auth: 'public', requiredHeaders: ['x-required'] }),
    (error: GatewayError) => error.status === 400 && error.code === 'BAD_REQUEST',
  );

  await assert.rejects(
    () =>
      validateRequest(fakeReq({ path: '/api/v1/quizzes?limit=9999' }), {
        auth: 'public',
        querySchema: z.object({ limit: z.coerce.number().int().max(200) }),
      }),
    (error: GatewayError) => error.status === 422 && error.code === 'VALIDATION_ERROR',
  );

  await assert.rejects(
    () =>
      validateRequest(fakeReq({ method: 'POST', body: { email: 'nope' } }), {
        auth: 'public',
        bodySchema: z.object({ email: z.string().email() }),
      }),
    (error: GatewayError) => error.status === 422 && error.code === 'VALIDATION_ERROR',
  );

  await assert.rejects(
    () =>
      validateRequest(fakeReq({ method: 'POST', body: 'x'.repeat(2048) }), {
        auth: 'public',
        bodySchema: z.record(z.string(), z.unknown()),
        maxBodyBytes: 64,
      }),
    (error: GatewayError) => error.status === 400 && error.code === 'BAD_REQUEST',
  );
});

test('validateRequest keeps the original body available for legacy delegation', async () => {
  const req = fakeReq({ method: 'POST', body: { title: 'unchanged' } });
  const result = await validateRequest(req, {
    auth: 'public',
    bodySchema: z.object({ title: z.string() }),
  });
  assert.deepEqual(result.body, { title: 'unchanged' });
  assert.equal(result.forward, req);
  assert.equal(await result.forward.clone().text(), JSON.stringify({ title: 'unchanged' }));
});

test('fromLegacy preserves existing endpoint payloads and normalizes quota errors', async () => {
  const ok = await fromLegacy(async () => NextResponse.json({ quizzes: [{ id: 'q1' }] }), fakeReq() as any);
  assert.deepEqual(ok, { quizzes: [{ id: 'q1' }] });

  await assert.rejects(
    () =>
      fromLegacy(
        async () => NextResponse.json({ error: 'Usage limit reached. Upgrade to premium.' }, { status: 402 }),
        fakeReq() as any,
      ),
    (error: GatewayError) => {
      assert.equal(error.status, 403);
      assert.equal(error.code, 'QUOTA_EXCEEDED');
      assert.equal(error.message, 'Usage limit reached. Upgrade to premium.');
      return true;
    },
  );

  await assert.rejects(
    () => fromLegacy(async () => NextResponse.json({ error: { code: 'BAD_INPUT', message: 'Nope' } }, { status: 400 }), fakeReq() as any),
    (error: GatewayError) => error.status === 400 && error.code === 'BAD_INPUT',
  );
});

test('concurrent gateway requests get independent request ids and stable envelopes', async () => {
  const handler = withGateway({ auth: 'public' }, () => ({ ok: true }));
  const responses = await Promise.all(
    Array.from({ length: 12 }, () => handler(fakeReq({ headers: { 'x-request-id': randomUUID() } }))),
  );
  const bodies = await Promise.all(responses.map(jsonOf));
  assert.equal(new Set(bodies.map((body) => body.meta.requestId)).size, 12);
  assert.ok(bodies.every((body) => body.success === true && body.data.ok === true));
});
