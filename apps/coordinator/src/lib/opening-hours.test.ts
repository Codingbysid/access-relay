import { describe, expect, it } from 'vitest';
import { hoursForVisitDay, visitOutsidePublishedHours } from './opening-hours.js';

const hours = ['Monday: Closed', 'Sunday: 11:00 AM – 7:00 PM'];

describe('opening hours helpers', () => {
  it('finds Sunday hours and flags a window that starts before opening', () => {
    expect(hoursForVisitDay(hours, '2026-12-13', 'Asia/Kolkata')).toMatch(/Sunday/);
    expect(visitOutsidePublishedHours(hours, '2026-12-13', '10:00', '12:00', 'Asia/Kolkata')).toBe(true);
    expect(visitOutsidePublishedHours(hours, '2026-12-13', '11:00', '13:30', 'Asia/Kolkata')).toBe(false);
  });
});
