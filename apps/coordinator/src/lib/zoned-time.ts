/**
 * Convert a local calendar date + wall-clock time in an IANA time zone to a UTC ISO instant.
 * Uses Intl only (no Temporal dependency). Rejects invalid calendar dates (e.g. 2026-02-30).
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

export function isValidCalendarDate(date: string): boolean {
  const match = DATE_RE.exec(date);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day
  );
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || !timeZone.trim()) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

interface ZonedWall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function readZonedWall(epochMs: number, timeZone: string): ZonedWall {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(new Date(epochMs));
  const pick = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((part) => part.type === type);
    if (!found) throw new Error(`Missing ${type} in zoned timestamp.`);
    return Number(found.value);
  };
  let hour = pick('hour');
  if (hour === 24) hour = 0;
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour,
    minute: pick('minute'),
    second: pick('second'),
  };
}

/**
 * Map local `YYYY-MM-DD` + `HH:MM` (or `HH:MM:SS`) in `timeZone` to a UTC ISO-8601 instant.
 */
export function zonedLocalToUtcIso(date: string, time: string, timeZone: string): string {
  if (!isValidCalendarDate(date)) {
    throw new Error(`Invalid calendar date: ${date}`);
  }
  const timeMatch = TIME_RE.exec(time);
  if (!timeMatch) {
    throw new Error(`Invalid local time: ${time}`);
  }
  if (!isValidTimeZone(timeZone)) {
    throw new Error(`Invalid IANA time zone: ${timeZone}`);
  }

  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] ?? '0');

  // Initial guess: treat the wall clock as if it were UTC, then correct using Intl.
  let guess = Date.UTC(year, month - 1, day, hour, minute, second);
  for (let i = 0; i < 4; i += 1) {
    const wall = readZonedWall(guess, timeZone);
    const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
    const desired = Date.UTC(year, month - 1, day, hour, minute, second);
    const delta = desired - asUtc;
    if (delta === 0) break;
    guess += delta;
  }

  const verified = readZonedWall(guess, timeZone);
  if (
    verified.year !== year ||
    verified.month !== month ||
    verified.day !== day ||
    verified.hour !== hour ||
    verified.minute !== minute ||
    verified.second !== second
  ) {
    throw new Error(
      `Local time ${date}T${time} does not exist in ${timeZone} (DST gap or invalid civil time).`,
    );
  }

  return new Date(guess).toISOString();
}
