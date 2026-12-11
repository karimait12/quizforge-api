import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isQuietHoursAt,
  isYesterdayInTimezone,
  localTimeInTimezone,
  normalizeTimezone,
  startOfDayInTimezone,
  wasActiveTodayInTimezone,
} from './timezone.ts';

test('normalizeTimezone falls back to Africa/Casablanca for invalid values', () => {
  assert.equal(normalizeTimezone('Europe/Paris'), 'Europe/Paris');
  assert.equal(normalizeTimezone('Not/AZone'), 'Africa/Casablanca');
  assert.equal(normalizeTimezone(''), 'Africa/Casablanca');
  assert.equal(normalizeTimezone(undefined), 'Africa/Casablanca');
});

test('startOfDayInTimezone resolves local midnight to the correct UTC instant', () => {
  // Casablanca is UTC+1 in December: local midnight Dec 9 = Dec 8 23:00 UTC.
  const start = startOfDayInTimezone(new Date('2026-12-09T15:04:05Z'), 'Africa/Casablanca');
  assert.equal(start.toISOString(), '2026-12-08T23:00:00.000Z');
  // New York is UTC-5 in December: local midnight Dec 9 = Dec 9 05:00 UTC.
  const nyStart = startOfDayInTimezone(new Date('2026-12-09T15:04:05Z'), 'America/New_York');
  assert.equal(nyStart.toISOString(), '2026-12-09T05:00:00.000Z');
});

test('quiet hours are evaluated in the user timezone, not server time', () => {
  // Quiet window 22:00-07:00 Casablanca (UTC+1 in Dec).
  // 21:30 UTC = 22:30 Casablanca -> quiet. 20:30 UTC = 21:30 Casablanca -> not quiet.
  assert.equal(isQuietHoursAt(new Date('2026-12-09T21:30:00Z'), 'Africa/Casablanca', '22:00', '07:00'), true);
  assert.equal(isQuietHoursAt(new Date('2026-12-09T20:30:00Z'), 'Africa/Casablanca', '22:00', '07:00'), false);
  // Same instant in Los Angeles (UTC-8): 13:30 local -> not quiet.
  assert.equal(isQuietHoursAt(new Date('2026-12-09T21:30:00Z'), 'America/Los_Angeles', '22:00', '07:00'), false);
});

test('quiet hours handle non-wrapping windows and missing config', () => {
  assert.equal(isQuietHoursAt(new Date('2026-12-09T12:00:00Z'), 'Africa/Casablanca', '13:00', '14:00'), true);
  assert.equal(isQuietHoursAt(new Date('2026-12-09T12:00:00Z'), 'Africa/Casablanca', null, null), false);
  assert.equal(isQuietHoursAt(new Date('2026-12-09T12:00:00Z'), 'Africa/Casablanca', '13:00', '13:00'), false);
});

test('streak window: activity yesterday (local) counts, today or older does not', () => {
  // Now: 2026-12-09T23:30Z = 2026-12-10 00:30 in Africa/Casablanca (UTC+1).
  // Yesterday local = Dec 9 = [Dec 8 23:00Z, Dec 9 23:00Z).
  const now = new Date('2026-12-09T23:30:00Z');
  const yesterdayEvening = new Date('2026-12-09T22:00:00Z'); // Dec 9 23:00 local
  const earlierToday = new Date('2026-12-09T23:15:00Z'); // Dec 10 00:15 local
  const dayBeforeYesterday = new Date('2026-12-08T22:00:00Z'); // Dec 8 23:00 local

  assert.equal(isYesterdayInTimezone(yesterdayEvening, now, 'Africa/Casablanca'), true);
  assert.equal(isYesterdayInTimezone(earlierToday, now, 'Africa/Casablanca'), false);
  assert.equal(isYesterdayInTimezone(dayBeforeYesterday, now, 'Africa/Casablanca'), false);
  assert.equal(isYesterdayInTimezone(null, now, 'Africa/Casablanca'), false);
});

test('daily reminder exclusion: already active today (local) is detected around midnight', () => {
  const now = new Date('2026-12-09T23:30:00Z'); // Dec 10 00:30 Casablanca
  assert.equal(wasActiveTodayInTimezone(new Date('2026-12-09T23:15:00Z'), now, 'Africa/Casablanca'), true);
  assert.equal(wasActiveTodayInTimezone(new Date('2026-12-09T22:00:00Z'), now, 'Africa/Casablanca'), false);
  assert.equal(wasActiveTodayInTimezone(null, now, 'Africa/Casablanca'), false);
  // Same instant in New York (UTC-5): Dec 9 18:15 local = still "today" there,
  // and "yesterday" at that moment for NY would be Dec 8 local = [Dec 8 05:00Z, Dec 9 05:00Z).
  assert.equal(isYesterdayInTimezone(new Date('2026-12-09T23:15:00Z'), now, 'America/New_York'), false);
  assert.equal(wasActiveTodayInTimezone(new Date('2026-12-09T23:15:00Z'), now, 'America/New_York'), true);
  assert.equal(isYesterdayInTimezone(new Date('2026-12-09T04:00:00Z'), now, 'America/New_York'), true);
});

test('localTimeInTimezone reports hour/weekday in the target zone', () => {
  // 2026-12-09 is a Wednesday.
  const local = localTimeInTimezone(new Date('2026-12-09T23:30:00Z'), 'Africa/Casablanca');
  assert.equal(local.hour, 0); // 00:30 next day local
  assert.equal(local.weekday, 4); // Thursday local
});
