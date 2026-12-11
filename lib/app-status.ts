// Shared, runtime-agnostic helpers for /api/app-status and the maintenance
// guard. Safe to import from both Next.js Edge middleware and Node routes.
// Everything is fail-open: a missing/broken DB read never turns maintenance on.

import { supabaseAdmin } from '@/lib/supabase-admin';

export type Lang = 'ar' | 'en' | 'fr';
export type PlatformHint = 'ios' | 'android' | 'web';

export type AppConfigRow = {
  id: number;
  maintenance_enabled: boolean;
  maintenance_title_ar: string | null;
  maintenance_title_en: string | null;
  maintenance_title_fr: string | null;
  maintenance_message_ar: string | null;
  maintenance_message_en: string | null;
  maintenance_message_fr: string | null;
  maintenance_eta: string | null;
  min_app_version: string | null;
  update_url_ios: string | null;
  update_url_android: string | null;
  updated_at: string;
};

export type AppStatusResponse = {
  maintenance: boolean;
  title: string | null;
  message: string | null;
  eta: string | null;
  minAppVersion: string | null;
  updateUrl: string | null;
  serverTime: string;
};

const APP_CONFIG_COLUMNS = [
  'id',
  'maintenance_enabled',
  'maintenance_title_ar',
  'maintenance_title_en',
  'maintenance_title_fr',
  'maintenance_message_ar',
  'maintenance_message_en',
  'maintenance_message_fr',
  'maintenance_eta',
  'min_app_version',
  'update_url_ios',
  'update_url_android',
  'updated_at',
].join(', ');

const CACHE_MS = 15_000;
let cached: { value: AppConfigRow | null; expiresAt: number } | null = null;
let inFlight: Promise<AppConfigRow | null> | null = null;

async function readAppConfig(): Promise<AppConfigRow | null> {
  const { data, error } = await supabaseAdmin
    .from('app_config')
    .select(APP_CONFIG_COLUMNS)
    .eq('id', 1)
    .maybeSingle();

  if (error) throw error;
  return (data as AppConfigRow | null) ?? null;
}

/**
 * 15-second in-memory cache with in-flight dedupe. A failed read is cached as
 * "no config" for the same window so a broken database cannot hammer Supabase
 * on every request, and so callers always fail open (maintenance = false).
 */
export async function getCachedAppConfig(): Promise<AppConfigRow | null> {
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (!inFlight) {
    inFlight = readAppConfig()
      .catch((error: unknown) => {
        console.error('[app-status] failed to read app_config (failing open)', error);
        return null;
      })
      .then((value) => {
        cached = { value, expiresAt: Date.now() + CACHE_MS };
        return value;
      })
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

/** Test-only escape hatch; never called from production request paths. */
export function clearAppConfigCacheForTests() {
  cached = null;
  inFlight = null;
}

export function parseLang(input?: string | null): Lang {
  const first = (input ?? '').split(',')[0]?.trim().split(';')[0]?.trim().toLowerCase() ?? '';
  const short = first.slice(0, 2);
  return short === 'ar' || short === 'fr' || short === 'en' ? short : 'en';
}

type RequestLike = {
  headers: Headers;
  nextUrl?: { searchParams: URLSearchParams };
};

export function localeFromRequest(req: RequestLike): Lang {
  const queryLang = req.nextUrl?.searchParams?.get('lang');
  return parseLang(queryLang ?? req.headers.get('accept-language'));
}

export function parsePlatform(param?: string | null, userAgent?: string | null): PlatformHint {
  const explicit = (param ?? '').toLowerCase();
  if (explicit === 'ios' || explicit === 'android') return explicit;
  const ua = (userAgent ?? '').toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'web';
}

export function platformFromRequest(req: RequestLike): PlatformHint {
  return parsePlatform(req.nextUrl?.searchParams?.get('platform') ?? null, req.headers.get('user-agent'));
}

type LocalizedPrefix = 'maintenance_title' | 'maintenance_message';

export function localizedText(
  row: AppConfigRow,
  prefix: LocalizedPrefix,
  lang: Lang
): string | null {
  const key = `${prefix}_${lang}` as keyof AppConfigRow;
  const value = row[key];
  if (typeof value === 'string' && value.trim()) return value;
  const fallback = row[`${prefix}_en` as keyof AppConfigRow];
  return typeof fallback === 'string' && fallback.trim() ? fallback : null;
}

export const DEFAULT_TITLES: Record<Lang, string> = {
  en: 'We’ll be right back',
  fr: 'Nous revenons très vite',
  ar: 'سنعود قريباً',
};

export const DEFAULT_MESSAGES: Record<Lang, string> = {
  en: 'QuizForge is under maintenance. Please try again shortly.',
  fr: 'QuizForge est en maintenance. Veuillez réessayer bientôt.',
  ar: 'كويزفورج تحت الصيانة. يُرجى المحاولة بعد قليل.',
};

export function maintenanceMessage(row: AppConfigRow | null, lang: Lang): string {
  return (row && localizedText(row, 'maintenance_message', lang)) || DEFAULT_MESSAGES[lang];
}

export function maintenanceTitle(row: AppConfigRow | null, lang: Lang): string {
  return (row && localizedText(row, 'maintenance_title', lang)) || DEFAULT_TITLES[lang];
}

export function pickUpdateUrl(row: AppConfigRow | null, platform: PlatformHint): string | null {
  if (!row) return null;
  if (platform === 'ios') return row.update_url_ios ?? null;
  if (platform === 'android') return row.update_url_android ?? null;
  return row.update_url_android ?? row.update_url_ios ?? null;
}

export function retryAfterSeconds(eta: string | null): number {
  if (!eta) return 60;
  const timestamp = new Date(eta).getTime();
  if (Number.isNaN(timestamp)) return 60;
  return Math.max(1, Math.ceil((timestamp - Date.now()) / 1000));
}

export function buildAppStatus(
  row: AppConfigRow | null,
  req: RequestLike
): AppStatusResponse {
  const lang = localeFromRequest(req);
  const maintenance = Boolean(row?.maintenance_enabled);
  return {
    maintenance,
    title: maintenance ? maintenanceTitle(row, lang) : null,
    message: maintenance ? maintenanceMessage(row, lang) : null,
    eta: maintenance ? (row?.maintenance_eta ?? null) : null,
    minAppVersion: row?.min_app_version ?? null,
    updateUrl: pickUpdateUrl(row, platformFromRequest(req)),
    serverTime: new Date().toISOString(),
  };
}

export function buildMaintenanceError(row: AppConfigRow | null, lang: Lang) {
  return {
    error: {
      code: 'MAINTENANCE',
      message: maintenanceMessage(row, lang),
      eta: row?.maintenance_eta ?? null,
    },
  };
}
