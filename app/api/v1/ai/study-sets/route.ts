import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { writePolicy } from '@/lib/api-gateway/policies';
import { POST as legacyCreate } from '@/app/api/study-sets/route';

export const runtime = 'nodejs';
export const maxDuration = 60;

const schema = z.object({ sourceId: z.string().min(1).max(64) }).passthrough();

export const POST = withGateway(
  writePolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyCreate, req),
);
