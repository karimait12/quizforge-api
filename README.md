# QuizForge Backend

Separate, deployable backend service (Next.js API routes recommended).

Responsibilities:
- Supabase admin (service role) operations
- PDF text extraction and normalization
- AI provider abstraction (Gemini / OpenAI / OpenAI-compatible)
- Quiz generation, validation (Zod), persistence
- Usage credits / quotas / rate limiting
- Auth verification

See the master prompt for full endpoint and database specifications.

Environment variables: see root `.env.example` (backend section).
For local backend development, copy the root `.env.example` to
`backend/.env.local` and set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`SUPABASE_ANON_KEY`, and the AI provider key. Next.js reads environment files
from the backend project directory; the Expo app's root `.env` is not loaded
when the backend runs from `backend/`.

User-scoped API routes require `SUPABASE_URL` and a Supabase anon/publishable
key. The backend accepts `SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
or the existing mobile app name `EXPO_PUBLIC_SUPABASE_ANON_KEY`.

### API CORS

Set `ALLOWED_ORIGINS` to a comma-separated list of exact browser origins, with no
trailing slashes, for example:

```text
ALLOWED_ORIGINS=http://localhost:8081,https://quizforge-api-git-master-karimait1s-projects.vercel.app,http://localhost:19006,https://your-web-domain.example
```

Configure the same variable in the Vercel backend project for Preview and
Production, replacing the example domain with the deployed web app's exact
origin. Local development automatically allows the three localhost origins
above; production only allows origins listed in `ALLOWED_ORIGINS`. Origins not
in the applicable list receive no `Access-Control-Allow-Origin` header.
Native mobile requests do not send an `Origin` header and are unaffected.

On Vercel, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`SUPABASE_ANON_KEY`, `ALLOWED_ORIGINS`, `ADMIN_SESSION_SECRET` (at least 32
characters), and the configured AI key for each required environment. Image
OCR uses Gemini and requires `GEMINI_API_KEY`; scanned-PDF OCR still requires
`OPENAI_API_KEY`. The Expo app must
point `EXPO_PUBLIC_API_BASE_URL` at the deployed backend.

The API still requires its existing authentication: a valid Supabase access
token in `Authorization: Bearer <token>` for user routes, the admin session
cookie for admin routes, and `CRON_SECRET` for protected scheduler routes.

If Vercel returns its **Security Checkpoint** page (HTTP 403 HTML) for API
requests or preflights, that response is generated before Next.js middleware
runs and cannot be fixed with CORS headers. In the Vercel project's Firewall
settings, allow API traffic (including `OPTIONS`) through to the production
deployment instead of challenging these API paths. Keep the backend's Supabase
token checks and admin/cron authorization enabled; they remain the access
controls for the API. Preview deployments can retain their existing protection.

Run the CORS smoke test from `backend/` after setting `BACKEND_URL`,
`ALLOWED_ORIGINS`, and `SUPABASE_ACCESS_TOKEN` (a valid Supabase access token):

```powershell
$env:BACKEND_URL = "https://quizforge-api-git-master-karimait1s-projects.vercel.app"
$env:ALLOWED_ORIGINS = "http://localhost:8081,http://localhost:19006"
$env:SUPABASE_ACCESS_TOKEN = "<valid-access-token>"
node scripts/test-cors.mjs
```

### AI Provider Fallback Chain

This backend supports multiple AI providers with automatic fallback. Configuration:

- `AI_PROVIDER=gemini` - Single provider mode (backward compatible)
- `AI_PROVIDERS=gemini,cloudflare` - Gemini first, Cloudflare fallback

Supported providers: `gemini`, `groq`, `openrouter`, `openai`, `openai-compatible`,
`cloudflare`

Per-provider timeout: `AI_PROVIDER_TIMEOUT_MS=25000` (default 25 seconds).
The interactive Solve endpoint uses a 40-second provider timeout and a 55-second
generation deadline, reserving time for the Cloudflare fallback within its
60-second route limit. Other generation requests use the configured timeout.

Circuit breaker: after 3 consecutive failures, a provider is skipped for 60 seconds. Per-instance only (no shared memory).

**Credential validation per request:**
- Unknown provider names throw an error
- Providers with missing credentials are skipped with a warning
- Gemini requires `GEMINI_API_KEY`
- Groq requires `GROQ_API_KEY` and `GROQ_MODEL`
- OpenRouter requires `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`
- OpenAI/compatible requires `OPENAI_API_KEY`
- Cloudflare requires `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`

Quiz requests use constrained JSON output schemas where the provider supports
them, including a non-empty `questions` array, and reserve up to 8,192 output
tokens. Gemini safety/recitation responses and token-truncated responses are
handled explicitly before trying the next configured provider.

`GEMINI_MODEL` and `OPENAI_MODEL` select provider-specific models when a
multi-provider fallback chain is enabled. `AI_MODEL` remains a backward-
compatible default for the primary `AI_PROVIDER`. Image OCR uses `GEMINI_MODEL`
(or the configured Gemini `AI_MODEL`) and `GEMINI_API_KEY`. `VISION_MODEL` (or
`OPENAI_MODEL`) selects the OpenAI vision model used for scanned-PDF OCR, which
requires `OPENAI_API_KEY`.

**Fall back reasons:**
- `SAFETY` / `RECITATION` / content filtering → move directly to the next provider
- `MAX_TOKENS` / `length` → retry once with a stricter prompt, then move to the next provider
- `429` (rate limit), `5xx` (server errors), timeouts, network errors → move to next provider
- `401/403` → log loudly as configuration problem, move to next provider
- JSON parse or Zod validation failure → retry once on same provider, then move on
- Input errors (empty text, file too large) → returned immediately, no fallback

Quiz generation rejects extracted source text shorter than 200 characters before
calling a model. PDF extraction falls back to OCR when text extraction is
unreadable; image imports use Gemini OCR and report a setup error when
`GEMINI_API_KEY` is missing. Scanned-PDF OCR remains on OpenAI.

**Logging:** Each generation logs the fallback path, e.g. `"gemini(429) -> cloudflare(ok)"`

**Credits:** Charged exactly once per successful generation, not once per attempt.

**Quiz persistence:** The `provider` and `model` columns (nullable) in the `quizzes` table record which provider produced each quiz.

## Maintenance mode (remote, no app build)

Run `supabase/migrations/0023_app_config_maintenance.sql`. It creates the
single-row `public.app_config` table (`id = 1`) and seeds it. RLS is enabled
**with no policies**: anon/authenticated users cannot read it; only the backend
service role can. The app never reads this table directly.

Toggle it from the Supabase SQL editor (no redeploy, no new app build):

```sql
-- Turn maintenance ON
update public.app_config
set maintenance_enabled = true,
    maintenance_title_en  = 'We''ll be right back',
    maintenance_message_en = 'QuizForge is getting a quick tune-up. Try again shortly.',
    maintenance_title_fr  = 'Nous revenons très vite',
    maintenance_message_fr = 'QuizForge fait l''objet d''une courte maintenance.',
    maintenance_title_ar  = 'سنعود قريباً',
    maintenance_message_ar = 'تجري صيانة سريعة على كويزفورج.',
    maintenance_eta       = now() + interval '30 minutes',
    updated_at            = now()
where id = 1;

-- Optional: require an update (installed app version < min_app_version)
update public.app_config
set min_app_version = '1.1.0',
    update_url_ios = 'https://apps.apple.com/app/mutamakin/id000000000',
    update_url_android = 'https://play.google.com/store/apps/details?id=com.quizforge.app'
where id = 1;

-- Turn maintenance OFF (the app dismisses the screen on its next 30s poll)
update public.app_config
set maintenance_enabled = false, maintenance_eta = null, updated_at = now()
where id = 1;
```

There is also an admin dashboard launcher at **`/admin/app-status`** (sidebar →
wrench icon, `settings:write`). It shows the live state and lets you flip
maintenance on/off, edit the ar/en/fr copy, set the ETA, and configure the
force-update version/store URLs. An authenticated admin session can call the
toggle API while maintenance is active.

Or POST to the secret-protected endpoint (header `x-maintenance-bypass` must
equal `MAINTENANCE_BYPASS_SECRET`, or use an admin settings cookie):

```bash
curl -X POST https://<backend>/api/admin/maintenance \
  -H 'Content-Type: application/json' \
  -H "x-maintenance-bypass: $MAINTENANCE_BYPASS_SECRET" \
  -d '{"maintenanceEnabled":true,"messageEn":"Back soon","eta":"2026-12-09T14:30:00Z"}'
```

Additional backend env vars:

- `MAINTENANCE_BYPASS_SECRET` — long random string used by the header bypass
  and the admin toggle. Required; compare is constant time.
- `ADMIN_USER_IDS` — comma-separated Supabase user IDs that bypass the 503
  guard while maintenance is on.

Endpoints/behaviour:

- `GET /api/app-status` is public, unauth'd and cached in memory for 15s
  (`Cache-Control: public, max-age=10`). Database failure returns
  `maintenance:false` (fail-open) and logs the error. Language comes from
  `?lang=` or `Accept-Language` (`ar`/`en`/`fr`, fallback `en`); `?platform=ios|android`
  (or the User-Agent) picks `updateUrl`.
- Every other `/api/*` route returns `503` with `Retry-After` and
  `{ "error": { "code": "MAINTENANCE", "message": "...", "eta": "..." } }`
  while maintenance is on — except `/api/health`, which stays reachable.
  `/api/admin/maintenance` is reachable with the bypass header so it can be
  turned off remotely.

## Push notifications

The app uses `expo-notifications` + the Expo Push Service. Sending a campaign requires
four links in the chain; if any is missing, nothing arrives:

1. **Build**: SDK 53+ does not support remote push in Expo Go. Install a development build
   (`eas build --profile development`) or a production build, and configure credentials:
   - Android: FCM V1 service account key in the Expo dashboard (see
     `docs.expo.dev/push-notifications/fcm-credentials`).
   - iOS: APNs push key (`eas credentials`).
   The `expo-notifications` config plugin in `app.json` must be present in the build.
2. **Permission + token on device**: open the app, sign in, accept the notification prompt.
   Settings shows the registered token (or the exact registration error).
3. **Token in Supabase**: `POST /api/push-tokens` stores it in `push_tokens`. Check with
   `GET /api/push-tokens` using the user's Supabase access token.
   `EXPO_PUBLIC_API_BASE_URL` must point at this backend — `localhost` only works on a simulator.
4. **Send**: admin panel → `/admin/notifications` → *Send*, or a scheduled campaign picked up by
   `POST /api/admin/notifications/process-due`.

### Diagnostics

- `GET /api/admin/notifications/diagnostics` (admin cookie): token count per platform, recent
  tokens (masked), campaign stats and recent delivery errors.
- `POST /api/admin/notifications/test` (admin cookie): `{"userId":"…"}` or `{"token":"ExponentPushToken[…]"}`
  sends a real test push and returns the Expo push tickets.
- Push tickets mean "Expo accepted it", not "device received it". Check receipts ~15 minutes later:
  `POST /api/admin/notifications/check-receipts` (requires `CRON_SECRET`).
  `DeviceNotRegistered` tokens are removed automatically.

### Scheduled campaigns (Vercel Hobby compatible)

Vercel Hobby only allows **one cron job per day**, so `vercel.json` keeps a single daily fallback
(`0 3 * * *`, ±59 min precision). The frequent jobs run in **Supabase Cron** instead:

1. Run migrations `0005_push_delivery_diagnostics.sql` and `0006_notification_scheduler.sql`.
2. Set `CRON_SECRET` in the Vercel backend environment.
3. Update the Vault secret created by the migration so it matches that value:

   ```sql
   select vault.update_secret(
     (select id from vault.secrets where name = 'quizforge_cron_secret'),
     'the-same-value-as-backend-CRON_SECRET'
   );
   ```

   If your backend URL changes, update the `quizforge_backend_url` secret the same way.

4. Verify with `select * from cron.job where jobname like 'quizforge-%';` and
   `select * from cron.job_run_details order by start_time desc limit 5;`
   (`net._http_response` holds the HTTP result of each call).

The Supabase jobs call `process-due` every 5 minutes and `check-receipts` every 15 minutes with
`Authorization: Bearer $CRON_SECRET`. Free Supabase projects pause after a week of inactivity and
jobs do not run while paused; the daily Vercel cron covers that gap.
If your Supabase project limits schedule frequency, use
`cron.alter_job(job_id := ..., schedule := '0 * * * *')` for an hourly fallback. An external
scheduler can also call the same two endpoints with the same header.

### Notification system (new)

Admin pages:
- /admin/notifications (overview)
- /admin/notifications/send
- /admin/notifications/campaigns
- /admin/notifications/scheduled
- /admin/notifications/history
- /admin/notifications/analytics
- /admin/notifications/automations
- /admin/notifications/settings
- /admin/notifications/preferences

User APIs:
- GET/PUT /api/notification-preferences
- GET/POST /api/in-app-notifications

Admin APIs:
- POST /api/admin/notifications/audience-count
- GET /api/admin/notifications/export

Run migration 0007_notification_system.sql in Supabase.

Run migrations through `0010_atomic_generation_credits.sql` in order. This
installs the atomic server-only generation-credit function used by both quiz
and Study Set creation routes.

Study source ingestion supports PDF, DOCX, PPTX, TXT, JPEG, PNG, and WebP files.
HEIC/HEIF image uploads must be converted before upload. Image OCR uses Gemini
and requires `GEMINI_API_KEY`; scanned-PDF OCR uses OpenAI and requires
`OPENAI_API_KEY`.

### Common failures

| Symptom | Cause / fix |
| --- | --- |
| No token in `push_tokens` | Expo Go, missing permission, or `EXPO_PUBLIC_API_BASE_URL=https://quizforge-api-git-master-karimait1s-projects.vercel.app` on a physical device |
| Ticket error `DeviceNotRegistered` | App uninstalled / notifications disabled; token is removed automatically |
| `InvalidCredentials` | Missing/expired FCM V1 key or APNs key in the Expo dashboard |
| `MismatchSenderId` | FCM credentials and `google-services.json` belong to different projects |
| Scheduled campaign never sends | No cron calling `process-due`, or campaign status is `draft` |
| Android notification never displays | `channelId: default` channel missing; rebuild after adding the config plugin |
