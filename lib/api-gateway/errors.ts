import { ZodError } from 'zod';

export class GatewayError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly extraHeaders?: Record<string, string>;
  readonly meta?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    options: {
      details?: unknown;
      headers?: Record<string, string>;
      meta?: Record<string, unknown>;
    } = {},
  ) {
    super(message);
    this.name = 'GatewayError';
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.extraHeaders = options.headers;
    this.meta = options.meta;
  }
}

export const badRequest = (message = 'Bad request', details?: unknown) =>
  new GatewayError(400, 'BAD_REQUEST', message, { details });

export const unauthorized = (message = 'Authentication required') =>
  new GatewayError(401, 'UNAUTHORIZED', message);

export const forbidden = (message = 'You do not have access to this resource', code = 'FORBIDDEN') =>
  new GatewayError(403, code, message);

export const notFound = (message = 'Resource not found') =>
  new GatewayError(404, 'NOT_FOUND', message);

export const conflict = (message = 'Conflict') => new GatewayError(409, 'CONFLICT', message);

export const methodNotAllowed = (message = 'Method not allowed') =>
  new GatewayError(405, 'METHOD_NOT_ALLOWED', message);

export const validationError = (message = 'Invalid request', details?: unknown) =>
  new GatewayError(422, 'VALIDATION_ERROR', message, { details });

export const tooManyRequests = (retryAfter: number, meta?: Record<string, unknown>) =>
  new GatewayError(429, 'TOO_MANY_REQUESTS', 'Too many requests. Please try again later.', {
    headers: { 'Retry-After': String(Math.max(1, retryAfter)) },
    meta: { retryAfter: Math.max(1, retryAfter), ...(meta ?? {}) },
  });

export const quotaExceeded = (resetAt: string | null) =>
  new GatewayError(
    403,
    'QUOTA_EXCEEDED',
    'Your monthly AI quota is exhausted. Upgrade your plan or wait for the next billing period.',
    { meta: { resetAt } },
  );

export const unavailable = (message = 'Service temporarily unavailable') =>
  new GatewayError(503, 'SERVICE_UNAVAILABLE', message);

export const internal = () =>
  new GatewayError(500, 'INTERNAL_SERVER_ERROR', 'An unexpected error occurred.');

/** Maps an HTTP status from a legacy route to a stable machine-readable code. */
export function codeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 402:
      return 'QUOTA_EXCEEDED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 405:
      return 'METHOD_NOT_ALLOWED';
    case 409:
      return 'CONFLICT';
    case 422:
      return 'VALIDATION_ERROR';
    case 429:
      return 'TOO_MANY_REQUESTS';
    case 502:
      return 'UPSTREAM_ERROR';
    case 503:
      return 'SERVICE_UNAVAILABLE';
    default:
      return status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST';
  }
}

/** Normalizes any thrown value into a safe GatewayError. Never leaks stacks. */
export function toGatewayError(error: unknown): GatewayError {
  if (error instanceof GatewayError) return error;

  if (error instanceof ZodError) {
    return validationError(
      'Request validation failed.',
      error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  // Duck-typed so the gateway does not import the heavy credit module.
  if (error && typeof error === 'object' && (error as { name?: string }).name === 'UsageLimitError') {
    return quotaExceeded(null);
  }

  return internal();
}
