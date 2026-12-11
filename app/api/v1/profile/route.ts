import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy, writePolicy } from '@/lib/api-gateway/policies';
import { GET as legacyGet, PATCH as legacyPatch } from '@/app/api/profile/route';

export const runtime = 'nodejs';

const patchSchema = z
  .object({
    name: z.string().min(1).max(60).optional(),
    full_name: z.string().min(1).max(60).optional(),
    avatarUrl: z.union([z.string().url().max(2048), z.null()]).optional(),
    avatar_url: z.union([z.string().url().max(2048), z.null()]).optional(),
    role: z.enum(['student', 'parent', 'teacher', 'other']).optional(),
    preferredLanguage: z.enum(['en', 'fr', 'ar']).optional(),
    preferred_language: z.enum(['en', 'fr', 'ar']).optional(),
  })
  .passthrough();

export const GET = withGateway(readPolicy(), (req) => fromLegacy(legacyGet, req));

export const PATCH = withGateway(
  writePolicy({ methods: ['PATCH'], bodySchema: patchSchema }),
  (req) => fromLegacy(legacyPatch, req),
);
