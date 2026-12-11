import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requestUser } from '@/lib/request-user';
import { runAutomation } from '@/lib/automations';

const schema = z.object({
  key: z.enum(['level_up', 'achievement_unlocked']),
  level: z.number().int().min(1).max(1000).optional(),
  label: z.string().trim().min(1).max(80).optional(),
});

/**
 * Client-fired game events (level up / badge earned). Identity comes from
 * the verified Supabase JWT; the automation only ever targets the caller.
 * Always 200 after auth+validation so a notification failure can never
 * break gameplay — runAutomation enforces enabled/preferences/caps.
 */
export async function POST(req: NextRequest) {
  const auth = await requestUser(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid automation event.' }, { status: 400 });
  }
  const { key, level, label } = parsed.data;

  try {
    const result = await runAutomation(key, auth.user.id, { level, label });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    console.warn('[automation-event] failed', {
      key,
      userId: auth.user.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ ok: true, skipped: true });
  }
}
