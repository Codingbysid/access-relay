import { describe, expect, it } from 'vitest';
import {
  buildProfile,
  todayLocalDate,
  validateRequirementDrafts,
  validateVisitFields,
} from './profile.js';

describe('todayLocalDate', () => {
  it('formats local YYYY-MM-DD', () => {
    const sample = new Date(2026, 11, 9, 20, 30, 0);
    expect(todayLocalDate(sample)).toBe('2026-12-09');
  });
});

describe('validateVisitFields', () => {
  it('accepts a valid visit window and IANA time zone', () => {
    expect(
      validateVisitFields({
        date: '2026-12-10',
        startTime: '10:30',
        endTime: '12:00',
        timeZone: 'Europe/London',
      }),
    ).toBeNull();
  });

  it('rejects endTime equal to or before startTime', () => {
    expect(
      validateVisitFields({
        date: '2026-12-10',
        startTime: '12:00',
        endTime: '12:00',
        timeZone: 'UTC',
      }),
    ).toMatch(/after start time/i);

    expect(
      validateVisitFields({
        date: '2026-12-10',
        startTime: '14:00',
        endTime: '12:00',
        timeZone: 'UTC',
      }),
    ).toMatch(/after start time/i);
  });

  it('rejects malformed dates and unknown time zones', () => {
    expect(
      validateVisitFields({
        date: '2026-99-99',
        startTime: '10:30',
        endTime: '12:00',
        timeZone: 'UTC',
      }),
    ).toMatch(/valid visit date/i);

    expect(
      validateVisitFields({
        date: '2026-02-30',
        startTime: '10:30',
        endTime: '12:00',
        timeZone: 'UTC',
      }),
    ).toMatch(/valid visit date/i);

    expect(
      validateVisitFields({
        date: '2026-12-10',
        startTime: '10:30',
        endTime: '12:00',
        timeZone: 'Mars/Olympus',
      }),
    ).toMatch(/valid IANA time zone/i);
  });
});

describe('buildProfile time zone conversion', () => {
  it('converts Asia/Kolkata local wall clock to UTC instead of appending Z', () => {
    const profile = buildProfile(
      [{ id: 'req-step', kind: 'step_free', required: true, enabled: true }],
      {
        date: '2026-12-10',
        startTime: '10:30',
        endTime: '12:00',
        timeZone: 'Asia/Kolkata',
      },
    );
    expect(profile.visit.startsAt).toBe('2026-12-10T05:00:00.000Z');
    expect(profile.visit.endsAt).toBe('2026-12-10T06:30:00.000Z');
    expect(profile.visit.timeZone).toBe('Asia/Kolkata');
  });
});

describe('validateRequirementDrafts', () => {
  it('flags missing or non-positive enabled width requirements', () => {
    expect(
      validateRequirementDrafts([
        { id: 'req-width', kind: 'min_clear_width_cm', required: true, value: undefined, enabled: true },
      ]),
    ).toMatch(/positive clear doorway width/i);
    expect(
      validateRequirementDrafts([
        { id: 'req-width', kind: 'min_clear_width_cm', required: true, value: 0, enabled: true },
      ]),
    ).toMatch(/positive clear doorway width/i);
    expect(
      validateRequirementDrafts([
        { id: 'req-width', kind: 'min_clear_width_cm', required: true, value: undefined, enabled: false },
        { id: 'req-width-ok', kind: 'min_clear_width_cm', required: true, value: 85, enabled: true },
      ]),
    ).toBeNull();
  });
});
