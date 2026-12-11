import { withGateway, GatewayError } from '@/lib/api-gateway';

export const runtime = 'nodejs';

/** Unknown v1 paths get the same JSON error envelope as every other v1 route. */
const notFoundRoute = withGateway({ auth: 'public' }, () => {
  throw new GatewayError(404, 'NOT_FOUND', 'Endpoint not found.');
});

export const GET = notFoundRoute;
export const POST = notFoundRoute;
export const PATCH = notFoundRoute;
export const PUT = notFoundRoute;
export const DELETE = notFoundRoute;
