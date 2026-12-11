import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { aiPolicy } from '@/lib/api-gateway/policies';
import { POST as legacyProcess } from '@/app/api/study-sets/process/route';

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.record(z.string(), z.unknown());

/** Document ingestion + OCR. Delegates to the existing processing pipeline. */
export const POST = withGateway(
  aiPolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyProcess, req),
);
