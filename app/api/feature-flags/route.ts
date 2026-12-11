import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function GET() {
  const { data, error } = await supabaseAdmin
    .from('feature_flags')
    .select('key, name, description, enabled, rollout_percentage, environment')
    .eq('environment', process.env.NODE_ENV === 'production' ? 'production' : 'development');

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(
    { flags: data ?? [] },
    { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } },
  );
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}