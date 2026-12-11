/**
 * Frontend ↔ backend integration smoke test.
 *
 * Tests OPTIONS preflight + GET for the four endpoints implicated in the
 * CORS/auth audit. Never prints tokens or other secrets.
 *
 * Usage (PowerShell):
 *   $env:BACKEND_URL = "https://backend-zeta-plum-71.vercel.app"
 *   $env:ORIGIN = "http://localhost:8081"
 *   # Optional: a valid Supabase access token from the signed-in app
 *   $env:SUPABASE_ACCESS_TOKEN = "<access-token>"
 *   node scripts/test-api-integration.mjs
 */
const baseUrl = (process.env.BACKEND_URL ?? 'https://backend-zeta-plum-71.vercel.app').replace(/\/+$/, '');
const origin = process.env.ORIGIN ?? 'http://localhost:8081';
const token = process.env.SUPABASE_ACCESS_TOKEN;
const bypass = process.env.MAINTENANCE_BYPASS_SECRET;

const ENDPOINTS = [
  { path: '/api/quizzes', protected: true, unauthStatus: 401 },
  { path: '/api/v1/profile', protected: true, unauthStatus: 401 },
  { path: '/api/app-status', protected: false, unauthStatus: 200 },
  // This route only implements POST; a bare GET returns 405 with CORS headers.
  { path: '/api/v1/ai/study-sets', protected: true, unauthStatus: 405 },
];

const preflightHeaders = {
  Origin: origin,
  'Access-Control-Request-Method': 'GET',
  'Access-Control-Request-Headers': 'authorization,content-type',
};

let failures = 0;
function check(label, condition, detail) {
  const status = condition ? 'PASS' : 'FAIL';
  if (!condition) failures += 1;
  console.log(`[${status}] ${label}${detail ? ` — ${detail}` : ''}`);
}

function corsHeaders(res) {
  return {
    allowOrigin: res.headers.get('access-control-allow-origin'),
    vary: res.headers.get('vary'),
    allowMethods: res.headers.get('access-control-allow-methods'),
    allowHeaders: res.headers.get('access-control-allow-headers'),
  };
}

for (const endpoint of ENDPOINTS) {
  console.log(`\n=== ${endpoint.path} ===`);

  const preflight = await fetch(`${baseUrl}${endpoint.path}`, {
    method: 'OPTIONS',
    headers: preflightHeaders,
  });
  const pf = corsHeaders(preflight);
  check(`${endpoint.path} OPTIONS status`, preflight.status === 204, `status=${preflight.status}`);
  check(`${endpoint.path} OPTIONS not redirected`, preflight.status < 300 || preflight.status === 204);
  check(
    `${endpoint.path} OPTIONS reflects allowed origin`,
    pf.allowOrigin === origin,
    `ACAO=${pf.allowOrigin ?? 'none'}`
  );
  check(`${endpoint.path} OPTIONS Vary: Origin`, /(?:^|,\s*)origin(?:,|$)/i.test(pf.vary ?? ''));
  check(`${endpoint.path} OPTIONS allows Authorization`, /Authorization/i.test(pf.allowHeaders ?? ''));

  const headers = { Origin: origin, Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  // For local verification against shared Supabase while maintenance is on.
  if (bypass) headers['x-maintenance-bypass'] = bypass;
  const get = await fetch(`${baseUrl}${endpoint.path}`, { method: 'GET', headers });
  const gh = corsHeaders(get);
  const body = await get.text();
  const maintenance = get.status === 503 && /MAINTENANCE/.test(body);
  const expected = token && endpoint.unauthStatus !== 405 ? 200 : endpoint.unauthStatus;
  check(
    `${endpoint.path} GET status`,
    get.status === expected || (maintenance && token),
    `status=${get.status}${maintenance ? ' (maintenance mode active)' : ''}`
  );
  check(`${endpoint.path} GET has CORS`, gh.allowOrigin === origin, `ACAO=${gh.allowOrigin ?? 'none'}`);
}

if (!token) {
  console.log('\nNOTE: SUPABASE_ACCESS_TOKEN was not set — authenticated GETs were not verified.');
}
console.log(`\n${failures === 0 ? 'All checks passed.' : `${failures} check(s) failed.`}`);
process.exitCode = failures === 0 ? 0 : 1;
