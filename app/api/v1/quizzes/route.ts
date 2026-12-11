import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy } from '@/lib/api-gateway/policies';
import { GET as legacyList } from '@/app/api/quizzes/route';

export const runtime = 'nodejs';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const GET = withGateway(
  readPolicy({ querySchema }),
  (req) => fromLegacy(legacyList, req),
);
