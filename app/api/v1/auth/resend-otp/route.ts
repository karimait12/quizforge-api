import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { publicPolicy } from '@/lib/api-gateway/policies';
import { POST as legacyResend } from '@/app/api/auth/resend-otp/route';

export const runtime = 'nodejs';

const schema = z.object({ email: z.string().email().max(320) }).passthrough();

export const POST = withGateway(
  publicPolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyResend, req),
);
