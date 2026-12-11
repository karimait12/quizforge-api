import { NextRequest, NextResponse } from 'next/server';
import { supabaseForUser } from '@/lib/supabase-admin';

export async function GET(req: NextRequest) {
  try {
    const authorization = req.headers.get('authorization');
    const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1].trim();
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const client = supabaseForUser(token);
    const { data: userData, error: userError } = await client.auth.getUser(token);
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Optional pagination (?limit=&offset=): when neither is present the
    // legacy full-list response is preserved for existing app builds.
    const searchParams = req.nextUrl.searchParams;
    const hasPaging = searchParams.has('limit') || searchParams.has('offset');
    const parsedLimit = Number(searchParams.get('limit') ?? 100);
    const limit = Number.isFinite(parsedLimit) ? Math.min(200, Math.max(1, Math.floor(parsedLimit))) : 100;
    const parsedOffset = Number(searchParams.get('offset') ?? 0);
    const offset = Number.isFinite(parsedOffset) ? Math.max(0, Math.floor(parsedOffset)) : 0;

    const query = client
      .from('quizzes')
      .select(hasPaging ? '*' : '*', hasPaging ? { count: 'exact' } : undefined)
      .order('created_at', { ascending: false });
    const { data, error, count } = hasPaging ? await query.range(offset, offset + limit - 1) : await query;

    if (error) {
      console.error('Study Set list query failed', { userId: userData.user.id, message: error.message });
      return NextResponse.json({ error: 'Could not load Study Sets.' }, { status: 500 });
    }
    if (hasPaging) {
      return NextResponse.json({ quizzes: data, total: count ?? data?.length ?? 0, limit, offset });
    }
    return NextResponse.json({ quizzes: data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load Study Sets.';
    console.error('Study Set list request failed', { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// CORS preflight for browser clients (Expo web).
export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
