import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { resolveAudience, countAudience } from '@/lib/notifications';
import { z } from 'zod';

const schema = z.object({
  audienceType: z.string().default('all'),
  userIds: z.array(z.string()).optional(),
  minLevel: z.number().optional(),
  maxLevel: z.number().optional(),
  plan: z.string().optional(),
  inactiveDays: z.number().optional(),
  language: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, 'notifications:read')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const filter: any = {
    type: parsed.data.audienceType,
    userIds: parsed.data.userIds,
    minLevel: parsed.data.minLevel,
    maxLevel: parsed.data.maxLevel,
    plan: parsed.data.plan,
    inactiveDays: parsed.data.inactiveDays,
    language: parsed.data.language,
  };
  const count = await countAudience(filter);
  return NextResponse.json({ ok: true, count });
}