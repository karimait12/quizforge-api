import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { writePolicy } from '@/lib/api-gateway/policies';
import { POST as legacyShare } from '@/app/api/quizzes/share/route';

export const runtime = 'nodejs';

const schema = z.record(z.string(), z.unknown());

export const POST = withGateway(
  writePolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyShare, req),
);
