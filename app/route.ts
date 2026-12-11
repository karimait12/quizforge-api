import { NextResponse } from 'next/server';

// Public health check so a deployment can be verified without auth.
export function GET() {
  return NextResponse.json({
    ok: true,
    service: 'quizforge-backend',
    time: new Date().toISOString(),
  });
}
