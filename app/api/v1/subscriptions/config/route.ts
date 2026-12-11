import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { publicPolicy } from '@/lib/api-gateway/policies';
import { GET as legacyConfig } from '@/app/api/billing/config/route';

export const runtime = 'nodejs';

/** Public, slow-changing pricing config — safe to cache at the edge. */
export const GET = withGateway(
  publicPolicy({ methods: ['GET'], cache: 'public', cacheMaxAge: 300, rateLimit: undefined }),
  (req) => fromLegacy(legacyConfig, req),
);
