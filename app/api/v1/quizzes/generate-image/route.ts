import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { generatePolicy } from '@/lib/api-gateway/policies';
import { POST as legacyGenerateImage } from '@/app/api/quizzes/generate-image/route';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Legacy route owns the detailed image/OCR validation; the gateway enforces
// shape, size and the shared AI policies before delegating.
const schema = z.record(z.string(), z.unknown());

export const POST = withGateway(
  generatePolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyGenerateImage, req),
);
