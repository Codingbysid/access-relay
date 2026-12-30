import { describe, expect, it } from 'vitest';
import { computeSourceAgeLabel } from './web-fallback.js';

describe('computeSourceAgeLabel', () => {
  const now = new Date('2026-12-31T00:00:00Z');

  it('returns "Date unknown" for null, undefined, empty, invalid, or future dates', () => {
    expect(computeSourceAgeLabel(null, now)).toBe('Date unknown');
    expect(computeSourceAgeLabel(undefined, now)).toBe('Date unknown');
    expect(computeSourceAgeLabel('', now)).toBe('Date unknown');
    expect(computeSourceAgeLabel('   ', now)).toBe('Date unknown');
    expect(computeSourceAgeLabel('not-a-date', now)).toBe('Date unknown');
    expect(computeSourceAgeLabel('2027-06-01', now)).toBe('Date unknown');
  });

  it('formats recent days accurately', () => {
    expect(computeSourceAgeLabel('2026-12-31', now)).toBe('Updated recently');
    expect(computeSourceAgeLabel('2026-12-30', now)).toBe('Updated recently');
    expect(computeSourceAgeLabel('2026-12-20', now)).toBe('11 days ago');
  });

  it('formats months accurately', () => {
    expect(computeSourceAgeLabel('2026-11-25', now)).toBe('1 month ago');
    expect(computeSourceAgeLabel('2026-08-31', now)).toBe('4 months ago');
  });

  it('formats years accurately', () => {
    expect(computeSourceAgeLabel('2025-12-01', now)).toBe('1 year ago');
    expect(computeSourceAgeLabel('2024-06-01', now)).toBe('2 years ago');
  });
});
