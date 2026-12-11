import { describe, expect, it } from 'vitest';
import { isValidCalendarDate, zonedLocalToUtcIso } from './zoned-time.js';

describe('isValidCalendarDate', () => {
  it('accepts real calendar dates', () => {
    expect(isValidCalendarDate('2026-12-10')).toBe(true);
    expect(isValidCalendarDate('2024-02-29')).toBe(true);
  });

  it('rejects impossible calendar dates like Feb 30', () => {
    expect(isValidCalendarDate('2026-02-30')).toBe(false);
    expect(isValidCalendarDate('2026-13-01')).toBe(false);
    expect(isValidCalendarDate('2026-00-10')).toBe(false);
    expect(isValidCalendarDate('2026-12-32')).toBe(false);
  });
});

describe('zonedLocalToUtcIso', () => {
  it('converts Asia/Kolkata wall clock to the correct UTC instant', () => {
    // 10:30 IST = 05:00 UTC
    expect(zonedLocalToUtcIso('2026-12-10', '10:30', 'Asia/Kolkata')).toBe(
      '2026-12-10T05:00:00.000Z',
    );
    expect(zonedLocalToUtcIso('2026-12-10', '12:00', 'Asia/Kolkata')).toBe(
      '2026-12-10T06:30:00.000Z',
    );
  });

  it('keeps UTC wall clock as UTC', () => {
    expect(zonedLocalToUtcIso('2026-12-10', '10:30', 'UTC')).toBe('2026-12-10T10:30:00.000Z');
  });

  it('rejects invalid calendar dates', () => {
    expect(() => zonedLocalToUtcIso('2026-02-30', '10:30', 'UTC')).toThrow(/Invalid calendar date/i);
  });
});
