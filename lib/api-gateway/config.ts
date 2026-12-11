import type { RateLimitPolicy } from './types.ts';

export const DEFAULT_MAX_BODY_BYTES = 1_048_576; // 1 MiB; large uploads use signed upload URLs.

export type RateLimitPreset = 'default' | 'read' | 'write' | 'auth' | 'ai' | 'generate';

const PRESETS: Record<RateLimitPreset, RateLimitPolicy> = {
  default: { bucket: 'default', limit: 120, windowSeconds: 3600 },
  read: { bucket: 'read', limit: 300, windowSeconds: 3600 },
  write: { bucket: 'write', limit: 60, windowSeconds: 3600 },
  // Public auth endpoints are primarily protected at the Vercel firewall/WAF.
  auth: { bucket: 'auth', limit: 10, windowSeconds: 3600 },
  ai: { bucket: 'ai', limit: 20, windowSeconds: 3600 },
  generate: { bucket: 'generate', limit: 20, windowSeconds: 3600 },
};

// Static references keep these values visible to bundler/env tooling and avoid
// dynamic process.env access. Format: GATEWAY_RATE_LIMIT_AI="limit:windowSeconds".
const ENV_OVERRIDES: Record<RateLimitPreset, string | undefined> = {
  default: process.env.GATEWAY_RATE_LIMIT_DEFAULT,
  read: process.env.GATEWAY_RATE_LIMIT_READ,
  write: process.env.GATEWAY_RATE_LIMIT_WRITE,
  auth: process.env.GATEWAY_RATE_LIMIT_AUTH,
  ai: process.env.GATEWAY_RATE_LIMIT_AI,
  generate: process.env.GATEWAY_RATE_LIMIT_GENERATE,
};

function envOverride(name: RateLimitPreset): Partial<RateLimitPolicy> | null {
  const raw = ENV_OVERRIDES[name];
  if (!raw) return null;
  const [limitRaw, windowRaw] = raw.split(':').map((part) => Number(part.trim()));
  if (!Number.isFinite(limitRaw) || limitRaw <= 0) return null;
  return {
    limit: Math.floor(limitRaw),
    ...(Number.isFinite(windowRaw) && windowRaw > 0 ? { windowSeconds: Math.floor(windowRaw) } : {}),
  };
}

export function rateLimitPreset(name: RateLimitPreset): RateLimitPolicy {
  const base = PRESETS[name];
  const override = envOverride(name);
  return {
    bucket: `gw:${base.bucket}`,
    limit: override?.limit ?? base.limit,
    windowSeconds: override?.windowSeconds ?? base.windowSeconds ?? 3600,
  };
}

export function maxBodyBytes(): number {
  const parsed = Number(process.env.GATEWAY_MAX_BODY_BYTES);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_MAX_BODY_BYTES;
}
