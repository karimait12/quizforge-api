import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { readPolicy, writePolicy } from '@/lib/api-gateway/policies';
import {
  GET as legacyGet,
  PATCH as legacyPatch,
  DELETE as legacyDelete,
} from '@/app/api/quizzes/[id]/route';

export const runtime = 'nodejs';

const patchSchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
    folderId: z.union([z.string().max(64), z.null()]).optional(),
    folder_id: z.union([z.string().max(64), z.null()]).optional(),
    questions: z.array(z.unknown()).min(1).max(200).optional(),
  })
  .passthrough();

export const GET = withGateway(readPolicy(), (req, _ctx, routeContext) =>
  fromLegacy(legacyGet, req, routeContext),
);

export const PATCH = withGateway(
  writePolicy({ methods: ['PATCH'], bodySchema: patchSchema }),
  (req, _ctx, routeContext) => fromLegacy(legacyPatch, req, routeContext),
);

export const DELETE = withGateway(writePolicy({ methods: ['DELETE'] }), (req, _ctx, routeContext) =>
  fromLegacy(legacyDelete, req, routeContext),
);
