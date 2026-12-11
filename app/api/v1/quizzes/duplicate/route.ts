import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { writePolicy } from '@/lib/api-gateway/policies';
import { POST as legacyDuplicate } from '@/app/api/quizzes/duplicate/route';

export const runtime = 'nodejs';

const schema = z.object({ shareToken: z.string().min(1).max(256) }).passthrough();

export const POST = withGateway(
  writePolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyDuplicate, req),
);
