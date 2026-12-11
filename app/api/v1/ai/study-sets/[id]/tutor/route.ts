import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { aiPolicy } from '@/lib/api-gateway/policies';
import { POST as legacyTutor } from '@/app/api/study-sets/[id]/tutor/route';

export const runtime = 'nodejs';
export const maxDuration = 60;

const schema = z
  .object({
    message: z.string().trim().min(1).max(2000),
    language: z.string().trim().max(16).optional(),
  })
  .passthrough();

export const POST = withGateway(
  aiPolicy({ methods: ['POST'], bodySchema: schema }),
  (req, _ctx, routeContext) => fromLegacy(legacyTutor, req, routeContext),
);
