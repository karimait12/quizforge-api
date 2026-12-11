import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy } from '@/lib/api-gateway/policies';
import { GET as legacyLeaderboard } from '@/app/api/leaderboard/route';

export const runtime = 'nodejs';

const querySchema = z.object({
  period: z.enum(['all', 'week', 'month']).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = withGateway(
  readPolicy({ querySchema }),
  (req) => fromLegacy(legacyLeaderboard, req),
);
