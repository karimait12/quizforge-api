import { readPolicy } from '@/lib/api-gateway/policies';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { GET as legacyShared } from '@/app/api/quizzes/shared/[token]/route';

export const runtime = 'nodejs';

/** Public-by-token read; an expired token is simply ignored by the legacy handler. */
export const GET = withGateway(readPolicy({ auth: 'optional' }), (req, _ctx, routeContext) =>
  fromLegacy(legacyShared, req, routeContext),
);
