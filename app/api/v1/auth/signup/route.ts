import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { publicPolicy } from '@/lib/api-gateway/policies';
import { POST as legacySignup } from '@/app/api/auth/signup/route';

export const runtime = 'nodejs';

const schema = z
  .object({
    email: z.string().email().max(320),
    password: z.string().min(6).max(256),
    fullName: z.string().min(2).max(60).optional(),
  })
  .passthrough();

export const POST = withGateway(
  publicPolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacySignup, req),
);
