import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';

export async function GET() {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, 'notifications:read')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [{ data: tokens }, { data: campaigns }, { data: deliveries }] = await Promise.all([
    supabaseAdmin
      .from('push_tokens')
      .select('user_id, platform, provider, token, updated_at, last_seen_at')
      .order('last_seen_at', { ascending: false })
      .limit(500),
    supabaseAdmin
      .from('notification_campaigns')
      .select('id, title, status, notification_type, audience, stats, sent_at, created_at')
      .order('created_at', { ascending: false })
      .limit(10),
    supabaseAdmin
      .from('notification_deliveries')
      .select('id, campaign_id, status, error, sent_at')
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  const byPlatform: Record<string, number> = {};
  for (const token of tokens ?? []) {
    byPlatform[token.platform] = (byPlatform[token.platform] ?? 0) + 1;
  }

  return NextResponse.json({
    ok: true,
    tokens: {
      total: tokens?.length ?? 0,
      byPlatform,
      recent: (tokens ?? []).map((item) => ({
        user_id: item.user_id,
        platform: item.platform,
        provider: item.provider,
        token: item.token ? `${item.token.slice(0, 20)}…${item.token.slice(-6)}` : null,
        last_seen_at: item.last_seen_at,
      })),
    },
    campaigns: campaigns ?? [],
    recentDeliveries: deliveries ?? [],
    config: {
      hasSupabaseUrl: Boolean(process.env.SUPABASE_URL),
      hasServiceRoleKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      hasCronSecret: Boolean(process.env.CRON_SECRET),
    },
  });
}
