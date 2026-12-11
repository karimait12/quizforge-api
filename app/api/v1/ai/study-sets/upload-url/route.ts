import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { writePolicy } from '@/lib/api-gateway/policies';
import { POST as legacyUploadUrl } from '@/app/api/study-sets/upload-url/route';

export const runtime = 'nodejs';
export const maxDuration = 30;

const schema = z.record(z.string(), z.unknown());

export const POST = withGateway(
  writePolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyUploadUrl, req),
);
