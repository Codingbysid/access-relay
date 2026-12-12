import { describe, expect, it } from 'vitest';
import {
  isBrandWideHomepage,
  listingWarningsForStop,
  placesAttributionNote,
  placesListingClaims,
} from './places-evidence.js';
import type { PlannerStop } from '../types.js';

describe('placesListingClaims', () => {
  it('emits listing_flag claims and never invents doorway centimetres', () => {
    const stop: PlannerStop = {
      id: 's1',
      label: 'ARAKU Coffee',
      placeId: 'ChIJ',
      googleMapsUri: 'https://maps.google.com/?cid=1',
      accessibilityOptions: {
        wheelchairAccessibleParking: false,
        wheelchairAccessibleEntrance: false,
        wheelchairAccessibleRestroom: null,
        wheelchairAccessibleSeating: false,
      },
      useOfficialWebsite: false,
    };
    const claims = placesListingClaims(stop, '2026-12-12T00:00:00.000Z');
    expect(claims.some((c) => c.property === 'step_free_entrance' && c.value === false)).toBe(true);
    expect(claims.every((c) => c.verificationState === 'listing_flag')).toBe(true);
    expect(claims.every((c) => c.property !== 'clear_width_cm')).toBe(true);
  });
});

describe('placesAttributionNote', () => {
  it('replaces leaked developer instructions with Powered by Google', () => {
    expect(
      placesAttributionNote('You must display a "Powered by Google" attribution when showing these results.'),
    ).toBe('Powered by Google');
  });
});

describe('listingWarningsForStop', () => {
  const base: PlannerStop = {
    id: 's1',
    label: 'ARAKU Coffee',
    address: 'Indiranagar, Bengaluru',
    useOfficialWebsite: false,
    accessibilityOptions: {
      wheelchairAccessibleParking: null,
      wheelchairAccessibleEntrance: false,
      wheelchairAccessibleRestroom: true,
      wheelchairAccessibleSeating: false,
    },
  };

  it('attributes each warning to one feature and this branch', () => {
    const warnings = listingWarningsForStop(base);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/ARAKU Coffee \(Indiranagar, Bengaluru\).*entrance/);
    expect(warnings[1]).toMatch(/seating/);
    expect(warnings.join(' ')).not.toMatch(/restroom|parking/);
  });
});

describe('isBrandWideHomepage', () => {
  it('flags bare roots and locale roots only', () => {
    expect(isBrandWideHomepage('https://araku.in/')).toBe(true);
    expect(isBrandWideHomepage('https://araku.in')).toBe(true);
    expect(isBrandWideHomepage('https://brand.com/en-gb/')).toBe(true);
    expect(isBrandWideHomepage('https://brand.com/stores/indiranagar')).toBe(false);
    expect(isBrandWideHomepage(null)).toBe(false);
  });
});
