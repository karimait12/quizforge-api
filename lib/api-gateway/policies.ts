import type { GatewayPolicy } from './types.ts';
import { rateLimitPreset } from './config.ts';

type Overrides = Partial<GatewayPolicy>;

export function publicPolicy(overrides: Overrides = {}): GatewayPolicy {
  return {
    auth: 'public',
    methods: ['POST'],
    // Public auth endpoints are rate-limited at the Vercel firewall/WAF; the
    // durable per-user RPC below only applies once identity is known.
    rateLimit: rateLimitPreset('auth'),
    cache: 'no-store',
    ...overrides,
  };
}

export function readPolicy(overrides: Overrides = {}): GatewayPolicy {
  return {
    auth: 'required',
    methods: ['GET'],
    rateLimit: rateLimitPreset('read'),
    cache: 'no-store',
    ...overrides,
  };
}

export function writePolicy(overrides: Overrides = {}): GatewayPolicy {
  return {
    auth: 'required',
    methods: ['POST', 'PATCH', 'PUT', 'DELETE'],
    rateLimit: rateLimitPreset('write'),
    cache: 'no-store',
    ...overrides,
  };
}

export function aiPolicy(overrides: Overrides = {}): GatewayPolicy {
  return {
    auth: 'required',
    methods: ['POST'],
    rateLimit: rateLimitPreset('ai'),
    quotaPreflight: true,
    cache: 'no-store',
    ...overrides,
  };
}

export function generatePolicy(overrides: Overrides = {}): GatewayPolicy {
  return {
    auth: 'required',
    methods: ['POST'],
    rateLimit: rateLimitPreset('generate'),
    quotaPreflight: true,
    cache: 'no-store',
    ...overrides,
  };
}
