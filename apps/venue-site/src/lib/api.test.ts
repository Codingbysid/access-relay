import { describe, expect, it } from 'vitest';
import {
  buildAuthHeaders,
  setDoorwayWidths,
  setLiftStatus,
  setOpeningHours,
  setToiletFacts,
} from './api.js';

describe('venue-site api helpers', () => {
  it('blocks test-subject auth outside DEV mode and uses bearer token in production', () => {
    expect(() => buildAuthHeaders({ mode: 'test', subject: 'seed-museum' }, false)).toThrow(
      /only permitted in local development/i,
    );
    expect(buildAuthHeaders({ mode: 'test', subject: 'seed-museum' }, true)).toEqual({
      Authorization: 'Bearer test:seed-museum',
      Accept: 'application/json',
    });
    expect(buildAuthHeaders({ mode: 'bearer', token: 'jwt.abc.xyz' }, false)).toEqual({
      Authorization: 'Bearer jwt.abc.xyz',
      Accept: 'application/json',
    });
  });

  it('toggles lift status between operational and unavailable and updates widths', () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const doc = {
      facts: [
        { id: 'f-lift-main', property: 'lift_state', value: 'operational' },
        { id: 'w-seg-main', property: 'clear_width_cm', value: 90, unit: 'cm' },
        { id: 'w-seg-side', property: 'clear_width_cm', value: 100, unit: 'cm' },
      ],
    };

    const unavailable = setLiftStatus(doc, 'unavailable', now);
    expect(unavailable.facts[0]?.value).toBe('unavailable');
    expect(unavailable.facts[0]?.observedAt).toBe('2026-12-09T12:00:00.000Z');
    expect(unavailable.facts[0]?.validUntil).toBe('2026-12-09T12:15:00.000Z');

    const operational = setLiftStatus(unavailable, 'operational', now, {
      validityWindow: 'demo_judging_30d',
    });
    expect(operational.facts[0]?.value).toBe('operational');
    expect(operational.facts[0]?.validUntil).toBe('2027-01-08T12:00:00.000Z');

    const widened = setDoorwayWidths(operational, { mainWidthCm: 95, sideWidthCm: 105 }, now);
    expect(widened.facts[1]?.value).toBe(95);
    expect(widened.facts[2]?.value).toBe(105);
  });

  it('sets toilet tri-state facts and opening hours without inventing values', () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const doc = {
      facts: [
        { id: 'f-toilet-present', property: 'toilet_present', value: true, state: 'known' },
        { id: 'f-toilet-grab', property: 'toilet_grab_rails', value: true, state: 'known' },
      ],
      visitOptions: [
        { id: 'opt-ground', label: 'Ground', requiredPathIds: [], opensAt: '09:00', closesAt: '17:00' },
      ],
    };

    const unknownToilet = setToiletFacts(
      doc,
      { toiletPresent: 'unknown', toiletGrabRails: 'false' },
      now,
    );
    expect(unknownToilet.facts[0]).toMatchObject({ value: null, state: 'unknown' });
    expect(unknownToilet.facts[1]).toMatchObject({ value: false, state: 'known' });

    const hours = setOpeningHours(unknownToilet, { opensAt: '10:00', closesAt: '18:30' });
    expect(hours.visitOptions?.[0]).toMatchObject({ opensAt: '10:00', closesAt: '18:30' });
  });
});
