import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { aiPolicy } from '@/lib/api-gateway/policies';
import { POST as legacySolve } from '@/app/api/solve/route';

export const runtime = 'nodejs';
export const maxDuration = 60;

const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('recognize'),
    storagePath: z.string().trim().min(1).max(500),
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.string().trim().max(120).optional(),
  }),
  z.object({
    action: z.literal('solve'),
    questionText: z.string().trim().min(3).max(20_000),
    explainSimply: z.boolean().default(false),
  }),
]);

export const POST = withGateway(
  aiPolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacySolve, req),
);
