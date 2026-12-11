import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy } from '@/lib/api-gateway/policies';
import { GET as legacyPodcast } from '@/app/api/study-sets/[id]/podcast/route';

export const runtime = 'nodejs';

export const GET = withGateway(readPolicy(), (req, _ctx, routeContext) =>
  fromLegacy(legacyPodcast, req, routeContext),
);
