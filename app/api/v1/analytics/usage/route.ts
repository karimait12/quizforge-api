import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy } from '@/lib/api-gateway/policies';
import { GET as legacyUsage } from '@/app/api/usage/route';

export const runtime = 'nodejs';

export const GET = withGateway(readPolicy(), (req) => fromLegacy(legacyUsage, req));
