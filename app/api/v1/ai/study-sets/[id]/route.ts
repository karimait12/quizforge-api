import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy } from '@/lib/api-gateway/policies';
import { GET as legacyGet } from '@/app/api/study-sets/[id]/route';

export const runtime = 'nodejs';

export const GET = withGateway(readPolicy(), (req, _ctx, routeContext) =>
  fromLegacy(legacyGet, req, routeContext),
);
