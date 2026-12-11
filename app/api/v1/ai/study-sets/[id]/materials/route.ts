import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { aiPolicy } from '@/lib/api-gateway/policies';
import { POST as legacyMaterials } from '@/app/api/study-sets/[id]/materials/route';

export const runtime = 'nodejs';
export const maxDuration = 120;

// Detailed method/config validation stays in the existing handler; the gateway
// enforces object shape, size, identity, rate limit and the quota preflight.
const schema = z.object({ method: z.string().min(1).max(64) }).passthrough();

export const POST = withGateway(
  aiPolicy({ methods: ['POST'], bodySchema: schema }),
  (req, _ctx, routeContext) => fromLegacy(legacyMaterials, req, routeContext),
);
