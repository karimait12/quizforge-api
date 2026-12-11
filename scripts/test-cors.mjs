import assert from 'node:assert/strict';

const backendUrl = process.env.BACKEND_URL ?? 'https://backend-zeta-plum-71.vercel.app';
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const accessToken = process.env.SUPABASE_ACCESS_TOKEN;

assert.ok(allowedOrigins.length, 'Set ALLOWED_ORIGINS before running this test.');
assert.ok(accessToken, 'Set SUPABASE_ACCESS_TOKEN to a valid Supabase access token.');

const apiUrl = new URL('/api/quizzes', backendUrl);
const allowedOrigin = allowedOrigins[0];
const disallowedOrigin = 'https://not-allowed.invalid';

const allowedPreflight = await fetch(apiUrl, {
  method: 'OPTIONS',
  headers: {
    Origin: allowedOrigin,
    'Access-Control-Request-Method': 'GET',
    'Access-Control-Request-Headers': 'authorization,content-type',
  },
});
assert.equal(allowedPreflight.status, 204, 'Allowed-origin preflight should return 204.');
assert.equal(
  allowedPreflight.headers.get('access-control-allow-origin'),
  allowedOrigin,
  'Allowed-origin preflight should reflect the exact configured origin.'
);
assert.match(allowedPreflight.headers.get('vary') ?? '', /(?:^|,\s*)origin(?:,|$)/i);
assert.equal(
  allowedPreflight.headers.get('access-control-allow-methods'),
  'GET, POST, PUT, PATCH, DELETE, OPTIONS'
);
assert.match(
  allowedPreflight.headers.get('access-control-allow-headers') ?? '',
  /Authorization/i,
  'Preflight must allow the Authorization header.'
);
assert.match(
  allowedPreflight.headers.get('access-control-allow-headers') ?? '',
  /Content-Type/i,
  'Preflight must allow the Content-Type header.'
);
assert.equal(allowedPreflight.headers.get('access-control-max-age'), '86400');

const disallowedPreflight = await fetch(apiUrl, {
  method: 'OPTIONS',
  headers: {
    Origin: disallowedOrigin,
    'Access-Control-Request-Method': 'GET',
  },
});
assert.equal(disallowedPreflight.status, 204, 'Preflight should be answered before auth.');
assert.equal(
  disallowedPreflight.headers.get('access-control-allow-origin'),
  null,
  'A disallowed origin must not receive Access-Control-Allow-Origin.'
);

const unauthenticatedGet = await fetch(apiUrl, {
  headers: { Origin: allowedOrigin },
});
assert.equal(unauthenticatedGet.status, 401, 'A missing token should remain unauthorized.');
assert.equal(
  unauthenticatedGet.headers.get('access-control-allow-origin'),
  allowedOrigin,
  'Unauthorized API responses should include CORS headers.'
);

const authorizedGet = await fetch(apiUrl, {
  headers: {
    Origin: allowedOrigin,
    Authorization: `Bearer ${accessToken}`,
  },
});
assert.equal(authorizedGet.status, 200, 'A valid token should retrieve quizzes successfully.');
assert.equal(
  authorizedGet.headers.get('access-control-allow-origin'),
  allowedOrigin,
  'Authorized API responses should include CORS headers.'
);
assert.match(authorizedGet.headers.get('vary') ?? '', /(?:^|,\s*)origin(?:,|$)/i);

console.log('CORS smoke test passed.');
