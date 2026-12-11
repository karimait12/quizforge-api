import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy } from '@/lib/api-gateway/policies';
import { GET as legacyProfile } from '@/app/api/profile/route';

export const runtime = 'nodejs';

/** Read-only alias of the authoritative profile record. */
export const GET = withGateway(readPolicy(), (req) => fromLegacy(legacyProfile, req));
