const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export function weekdayName(date: string, timeZone: string): string {
  try {
    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(
      new Date(`${date}T12:00:00`),
    );
    return weekday;
  } catch {
    const [y, m, d] = date.split('-').map(Number);
    if (!y || !m || !d) return '';
    return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? '';
  }
}

export function hoursForVisitDay(
  openingHours: string[] | undefined,
  date: string,
  timeZone: string,
): string | null {
  if (!openingHours || openingHours.length === 0) return null;
  const day = weekdayName(date, timeZone);
  if (!day) return null;
  const row = openingHours.find((line) => line.toLowerCase().startsWith(day.toLowerCase()));
  return row ?? null;
}

function parseClock(token: string): number | null {
  const m = token.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  const mer = m[3]?.toUpperCase();
  if (mer === 'PM' && hours < 12) hours += 12;
  if (mer === 'AM' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

/** True when the visit window falls outside published hours for that weekday. */
export function visitOutsidePublishedHours(
  openingHours: string[] | undefined,
  date: string,
  startTime: string,
  endTime: string,
  timeZone: string,
): boolean {
  const row = hoursForVisitDay(openingHours, date, timeZone);
  if (!row) return false;
  if (/closed/i.test(row)) return true;
  const range = row.replace(/^[^:]+:\s*/, '');
  const parts = range.split(/[–—-]/).map((p) => p.trim());
  if (parts.length < 2) return false;
  const open = parseClock(parts[0] ?? '');
  const close = parseClock(parts[1] ?? '');
  const start = parseClock(startTime);
  const end = parseClock(endTime);
  if (open === null || close === null || start === null || end === null) return false;
  return start < open || end > close;
}
