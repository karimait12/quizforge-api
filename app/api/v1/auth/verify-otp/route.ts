import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { publicPolicy } from '@/lib/api-gateway/policies';
import { POST as legacyVerify } from '@/app/api/auth/verify-otp/route';

export const runtime = 'nodejs';

const schema = z
  .object({ email: z.string().email().max(320), code: z.string().min(4).max(16) })
  .passthrough();

export const POST = withGateway(
  publicPolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyVerify, req),
);
