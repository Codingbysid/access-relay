import { describe, expect, it } from 'vitest';
import { buildSampleExternalProfile } from './ProtocolInspector.js';

describe('buildSampleExternalProfile', () => {
  it('anchors the sample visit to the live clock instead of a frozen date', () => {
    const now = new Date('2027-03-05T08:15:00.000Z');
    const profile = buildSampleExternalProfile(now);
    expect(profile.visit.startsAt).toBe('2027-03-05T08:15:00.000Z');
    expect(profile.visit.endsAt).toBe('2027-03-05T09:45:00.000Z');
    expect(JSON.stringify(profile)).not.toContain('2026-12-10');
  });

  it('defaults to the current time', () => {
    const before = Date.now();
    const profile = buildSampleExternalProfile();
    expect(Date.parse(profile.visit.startsAt)).toBeGreaterThanOrEqual(before);
  });
});
