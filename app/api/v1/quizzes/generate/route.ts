import { z } from 'zod';
import { withGateway, fromLegacy } from '@/lib/api-gateway';
import { generatePolicy } from '@/lib/api-gateway/policies';
import { POST as legacyGenerate } from '@/app/api/quizzes/generate/route';

export const runtime = 'nodejs';
export const maxDuration = 60;

const schema = z.object({
  sourceType: z.enum(['pdf', 'text']),
  sourceKind: z.enum(['file', 'image', 'text', 'url', 'video']).optional(),
  sourceTitle: z.string().trim().max(160).optional(),
  sourceUrl: z.string().url().max(2048).optional(),
  text: z.string().max(400_000).optional(),
  filePath: z.string().max(512).optional(),
  language: z.enum(['auto', 'ar', 'fr', 'en']),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  questionCount: z.number().int().min(1).max(20).default(5),
  questionTypes: z.array(z.enum(['multiple_choice', 'true_false', 'short_answer'])).min(1).max(3),
});

export const POST = withGateway(
  generatePolicy({ methods: ['POST'], bodySchema: schema }),
  (req) => fromLegacy(legacyGenerate, req),
);
