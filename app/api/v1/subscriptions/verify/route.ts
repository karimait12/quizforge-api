import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { writePolicy } from '@/lib/api-gateway/policies';
import { POST as legacyVerify } from '@/app/api/billing/verify/route';

export const runtime = 'nodejs';

const schema = z
  .object({
    platform: z.enum(['ios', 'android', 'web']),
    productId: z.string().max(160).optional(),
    transactionId: z.string().max(256).optional(),
    appUserId: z.string().max(256).optional(),
  })
  .passthrough();

export const POST = withGateway(
  writePolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyVerify, req),
);
