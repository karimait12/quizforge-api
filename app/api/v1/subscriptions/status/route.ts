import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy } from '@/lib/api-gateway/policies';
import { GET as legacyStatus } from '@/app/api/billing/subscription/route';

export const runtime = 'nodejs';

export const GET = withGateway(readPolicy(), (req) => fromLegacy(legacyStatus, req));
