import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

/**
 * Deep health check: verifies database reachability and reports which
 * required environment variables are present (names only, never values).
 * Shallow liveness remains at GET /.
 */
export async function GET() {
  const startedAt = Date.now();
  let dbOk = false;
  let dbLatencyMs: number | null = null;
  try {
    const dbStart = Date.now();
    const result = await Promise.race([
      supabaseAdmin.from('profiles').select('id').limit(1),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('database timeout')), 3000),
      ),
    ]);
    dbLatencyMs = Date.now() - dbStart;
    dbOk = !('error' in result && result.error);
  } catch {
    dbOk = false;
  }

  const envPresent = (name: string) => Boolean(process.env[name]?.trim());
  const checks = {
    database: dbOk,
    supabaseUrl: envPresent('SUPABASE_URL'),
    serviceRoleKey: envPresent('SUPABASE_SERVICE_ROLE_KEY'),
    adminSessionSecret: (process.env.ADMIN_SESSION_SECRET?.length ?? 0) >= 32,
    cronSecret: envPresent('CRON_SECRET'),
    anyAiProviderKey: [
      'GEMINI_API_KEY',
      'OPENAI_API_KEY',
      'GROQ_API_KEY',
      'OPENROUTER_API_KEY',
      'CLOUDFLARE_API_TOKEN',
    ].some(envPresent),
  };

  const ok = dbOk;
  return NextResponse.json(
    {
      ok,
      service: 'quizforge-backend',
      time: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      dbLatencyMs,
      checks,
    },
    { status: ok ? 200 : 503 },
  );
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
