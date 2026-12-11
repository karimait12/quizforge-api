export const DEFAULT_TIMEZONE = 'Africa/Casablanca';

export function normalizeTimezone(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return DEFAULT_TIMEZONE;
  const tz = value.trim();
  try {
    // Throws RangeError for invalid IANA names.
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function partsInTimezone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** UTC offset (ms) of `timeZone` at the given instant: local - UTC. */
function timezoneOffsetMs(date: Date, timeZone: string): number {
  const p = partsInTimezone(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function startOfDayForLocalDate(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  const localMidnightAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  const offset = timezoneOffsetMs(new Date(localMidnightAsUtc), timeZone);
  return new Date(localMidnightAsUtc - offset);
}

/**
 * Start of the local calendar day containing `date` in `timeZone`,
 * returned as a UTC instant. Used as the daily-cap window start so the
 * "1 push per day" budget resets at local midnight per user.
 */
export function startOfDayInTimezone(date: Date, timeZoneInput: unknown): Date {
  const timeZone = normalizeTimezone(timeZoneInput);
  const p = partsInTimezone(date, timeZone);
  return startOfDayForLocalDate(p.year, p.month, p.day, timeZone);
}

/** Start of yesterday (local calendar day before the day containing `date`). */
export function startOfYesterdayInTimezone(date: Date, timeZoneInput: unknown): Date {
  const timeZone = normalizeTimezone(timeZoneInput);
  const p = partsInTimezone(date, timeZone);
  const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day - 1));
  return startOfDayForLocalDate(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    timeZone,
  );
}

/**
 * Mirrors the streak_protection candidate window in migration 0020:
 * last activity fell yesterday in the user's timezone
 * [start of yesterday, start of today).
 */
export function isYesterdayInTimezone(
  activity: Date | null | undefined,
  now: Date,
  timeZoneInput: unknown,
): boolean {
  if (!activity || Number.isNaN(activity.getTime())) return false;
  const startToday = startOfDayInTimezone(now, timeZoneInput);
  const startYesterday = startOfYesterdayInTimezone(now, timeZoneInput);
  const t = activity.getTime();
  return t >= startYesterday.getTime() && t < startToday.getTime();
}

/**
 * Mirrors the daily_study_reminder exclusion in migration 0020:
 * the user was already active today in their timezone.
 */
export function wasActiveTodayInTimezone(
  activity: Date | null | undefined,
  now: Date,
  timeZoneInput: unknown,
): boolean {
  if (!activity || Number.isNaN(activity.getTime())) return false;
  return activity.getTime() >= startOfDayInTimezone(now, timeZoneInput).getTime();
}

export function localTimeInTimezone(date: Date, timeZoneInput: unknown) {
  const timeZone = normalizeTimezone(timeZoneInput);
  const p = partsInTimezone(date, timeZone);
  // JS weekday: 0=Sunday … 6=Saturday, computed from the local calendar date.
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { hour: p.hour, minute: p.minute, weekday };
}

function parseTimeToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return Number.isFinite(minutes) ? minutes : null;
}

/**
 * Quiet-hours evaluation in the user's timezone (handles windows that wrap
 * past midnight). Returns false when no window is configured.
 */
export function isQuietHoursAt(
  date: Date,
  timeZoneInput: unknown,
  quietStart: string | null | undefined,
  quietEnd: string | null | undefined,
): boolean {
  const start = parseTimeToMinutes(quietStart);
  const end = parseTimeToMinutes(quietEnd);
  if (start === null || end === null || start === end) return false;
  const { hour, minute } = localTimeInTimezone(date, timeZoneInput);
  const current = hour * 60 + minute;
  if (start < end) return current >= start && current < end;
  return current >= start || current < end;
}
