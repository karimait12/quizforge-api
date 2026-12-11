import type { NextRequest } from 'next/server';
import type { GatewayPolicy, HttpMethod } from './types.ts';
import { badRequest, validationError, methodNotAllowed } from './errors.ts';
import { maxBodyBytes } from './config.ts';

export interface ValidatedRequest {
  body?: unknown;
  query?: unknown;
  /** Fresh request when the body was consumed for validation. */
  forward: NextRequest;
}

const NO_BODY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function validateRequest(
  req: NextRequest,
  policy: GatewayPolicy,
): Promise<ValidatedRequest> {
  if (policy.methods?.length && !policy.methods.includes(req.method as HttpMethod)) {
    throw methodNotAllowed();
  }

  for (const header of policy.requiredHeaders ?? []) {
    if (!req.headers.get(header)) {
      throw badRequest(`Missing required header: ${header}`.slice(0, 160));
    }
  }

  let query: unknown;
  if (policy.querySchema) {
    const rawQuery = Object.fromEntries(req.nextUrl.searchParams.entries());
    const parsedQuery = policy.querySchema.safeParse(rawQuery);
    if (!parsedQuery.success) {
      throw validationError('Invalid query parameters.', parsedQuery.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })));
    }
    query = parsedQuery.data;
  }

  let body: unknown;
  if (policy.bodySchema && !NO_BODY_METHODS.has(req.method)) {
    const limit = policy.maxBodyBytes ?? maxBodyBytes();
    const declared = Number(req.headers.get('content-length') ?? 0);
    if (Number.isFinite(declared) && declared > limit) {
      throw badRequest('Request payload is too large.');
    }

    let text: string;
    try {
      // Clone first so the original request body remains available to the
      // existing handler that the gateway delegates to.
      text = await req.clone().text();
    } catch {
      throw badRequest('Could not read request body.');
    }
    if (new TextEncoder().encode(text).length > limit) {
      throw badRequest('Request payload is too large.');
    }

    try {
      body = JSON.parse(text);
    } catch {
      throw badRequest('Request body must be valid JSON.');
    }

    const parsed = policy.bodySchema.safeParse(body);
    if (!parsed.success) {
      throw validationError('Request validation failed.', parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })));
    }
    body = parsed.data;
  }

  return { body, query, forward: req };
}
