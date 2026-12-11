import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { aiPolicy } from '@/lib/api-gateway/policies';
import { POST as legacyTranscribe } from '@/app/api/transcribe/route';

export const runtime = 'nodejs';
export const maxDuration = 60;

const schema = z.record(z.string(), z.unknown());

export const POST = withGateway(
  aiPolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyTranscribe, req),
);
