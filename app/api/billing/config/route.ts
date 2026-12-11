import { NextResponse } from 'next/server';
import { getBillingConfig, purchasesVerifiable } from '@/lib/billing-config';

/** Public: the plan comparison shows real, server-owned billing terms. */
export async function GET() {
  try {
    const config = await getBillingConfig();
    return NextResponse.json(
      {
        config,
        purchasesEnabled: purchasesVerifiable(),
        source: 'server',
      },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } },
    );
  } catch {
    // Never ship invented pricing when the configuration cannot be read.
    return NextResponse.json(
      {
        error: 'Billing configuration is temporarily unavailable.',
        purchasesEnabled: false,
      },
      { status: 503 }
    );
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
