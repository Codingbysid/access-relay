import type { EvidenceClaim, VenueEvidenceRecord } from '@accessrelay/contracts';
import type { PlannerStop } from '../types.js';

function listingClaim(
  stop: PlannerStop,
  retrievedAt: string,
  property: EvidenceClaim['property'],
  value: boolean,
): EvidenceClaim {
  const maps = stop.googleMapsUri ?? 'https://maps.google.com/';
  return {
    venueId: stop.placeId ?? stop.id,
    branchName: stop.label,
    property,
    value,
    state: 'known',
    sourceUrl: maps,
    sourceType: 'google_places',
    supportingQuote: '',
    retrievedAt,
    observedOrPublishedAt: null,
    verificationState: 'listing_flag',
    unit: null,
  };
}

/** Convert Places accessibilityOptions into listing_flag claims. Never invents centimetres. */
export function placesListingClaims(stop: PlannerStop, retrievedAt: string): EvidenceClaim[] {
  const opts = stop.accessibilityOptions;
  if (!opts) return [];
  const claims: EvidenceClaim[] = [];
  if (typeof opts.wheelchairAccessibleEntrance === 'boolean') {
    claims.push(
        listingClaim(stop, retrievedAt, 'step_free_entrance', opts.wheelchairAccessibleEntrance),
    );
  }
  if (typeof opts.wheelchairAccessibleRestroom === 'boolean') {
    claims.push(
        listingClaim(stop, retrievedAt, 'accessible_toilet', opts.wheelchairAccessibleRestroom),
    );
  }
  if (typeof opts.wheelchairAccessibleParking === 'boolean') {
    claims.push(
        listingClaim(stop, retrievedAt, 'accessible_parking', opts.wheelchairAccessibleParking),
    );
  }
  return claims;
}

export function mergePlacesClaims(
  record: VenueEvidenceRecord,
  stop: PlannerStop,
): VenueEvidenceRecord {
  const extra = placesListingClaims(stop, record.retrievedAt);
  if (extra.length === 0) return record;
  return { ...record, claims: [...record.claims, ...extra] };
}

export function placesAttributionNote(note: string | undefined): string {
  if (!note) return 'Venue search powered by Google Places.';
  if (/you must display/i.test(note) || /powered by google/i.test(note)) {
    return 'Powered by Google';
  }
  return note;
}
