import { describe, expect, it } from 'vitest';
import { EVIDENCE_PROPERTIES, EVIDENCE_SOURCE_TYPES, EVIDENCE_VERIFICATION_STATES, FACT_PROPERTIES, REASON_CODES, TOILET_FEATURES, WEBSITE_FETCH_STATUSES, type EvidenceClaim, type VenueEvidenceRecord } from './index.js';
import { accessFactSchema, accessSnapshotSchema, evidenceClaimSchema, venueEvidenceRecordSchema } from './schemas.js';
import { MAX_PUBLIC_SNAPSHOT_BYTES, validateAccessSnapshot, validateRequirementProfile, validateVenueEvidenceRecord } from './validate.js';

const SOURCE = {
  url: 'https://museum.example/access',
  label: 'Demo access sheet',
  publisherRole: 'operator',
};

function snapshot(patch?: Record<string, unknown>) {
  return {
    schemaVersion: '1.0',
    venueId: 'museum-demo',
    revision: 1,
    publishedAt: '2026-12-08T09:00:00.000Z',
    dataMode: 'demo',
    timeZone: 'UTC',
    facts: [
      {
        id: 'w-seg-main',
        subjectId: 'seg-main',
        property: 'clear_width_cm',
        value: 90,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt: '2026-12-08T09:00:00.000Z',
        validUntil: '2026-12-31T00:00:00.000Z',
      },
      {
        id: 's-seg-main',
        subjectId: 'seg-main',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source: SOURCE,
        observedAt: '2026-12-08T09:00:00.000Z',
        validUntil: '2026-12-31T00:00:00.000Z',
      },
    ],
    nodes: [
      { id: 'ent-main', kind: 'entrance' },
      { id: 'gal-1', kind: 'gallery' },
    ],
    segments: [{ id: 'seg-main', from: 'ent-main', to: 'gal-1', factIds: ['w-seg-main', 's-seg-main'] }],
    paths: [{ id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-main'], factIds: [] }],
    visitOptions: [
      {
        id: 'opt-main',
        label: 'Main visit',
        requiredPathIds: ['p-main'],
        opensAt: '09:00',
        closesAt: '17:00',
      },
    ],
    pathInventoryComplete: true,
    ...patch,
  };
}

const profile = {
  schemaVersion: '1.0',
  requirements: [{ id: 'req-width', kind: 'min_clear_width_cm', value: 85, required: true }],
  visit: {
    startsAt: '2026-12-08T10:30:00.000Z',
    endsAt: '2026-12-08T12:00:00.000Z',
    timeZone: 'UTC',
  },
};

describe('contract schemas', () => {
  it('accepts a connected snapshot and a requirement profile', () => {
    expect(validateAccessSnapshot(snapshot()).ok).toBe(true);
    expect(validateRequirementProfile(profile).ok).toBe(true);
  });

  it('freezes the reason codes and property registry used by the schemas', () => {
    expect([...REASON_CODES]).toEqual([
      'SUPPORTED',
      'WIDTH_BELOW_REQUIREMENT',
      'STEP_PRESENT',
      'FACILITY_UNAVAILABLE',
      'MISSING_FACT',
      'STALE_FACT',
      'PARTIAL_TEMPORAL_COVERAGE',
      'CONFLICTING_FACTS',
      'UNSUPPORTED_REQUIREMENT',
      'PATH_INCOMPLETE',
      'OUTSIDE_OPENING_INTERVAL',
      'FUTURE_STATUS_UNCONFIRMED',
    ]);
    expect(accessFactSchema.properties.property.enum).toEqual([...FACT_PROPERTIES]);
    expect([...TOILET_FEATURES]).toEqual(['present', 'grab_rails']);
    expect(accessSnapshotSchema.properties.schemaVersion).toMatchObject({ const: '1.0' });
  });

  it('rejects a generic accessible label instead of a supported property', () => {
    const body = snapshot();
    const facts = body.facts as Array<Record<string, unknown>>;
    const width = facts[0];
    if (!width) throw new Error('missing fact');
    width.property = 'accessible';
    width.value = true;
    delete width.unit;
    const result = validateAccessSnapshot(body);
    expect(result.ok).toBe(false);
  });

  it('rejects an extra field on the snapshot', () => {
    expect(validateAccessSnapshot({ ...snapshot(), accessible: true }).ok).toBe(false);
  });

  it('rejects an unsupported schema version', () => {
    expect(validateAccessSnapshot(snapshot({ schemaVersion: '9.0' })).ok).toBe(false);
  });

  it('rejects duplicate fact ids', () => {
    const body = snapshot();
    const facts = body.facts as Array<Record<string, unknown>>;
    const copy = { ...facts[0], id: 'w-seg-main' };
    facts.push(copy);
    expect(validateAccessSnapshot(body).ok).toBe(false);
  });

  it('rejects a segment that points at a missing node', () => {
    const body = snapshot();
    const segment = (body.segments as Array<Record<string, unknown>>)[0];
    if (!segment) throw new Error('missing segment');
    segment.from = 'ent-missing';
    expect(validateAccessSnapshot(body).ok).toBe(false);
  });

  it('rejects a declared path whose segments do not connect', () => {
    const body = snapshot();
    (body.nodes as Array<{ id: string; kind: string }>).push({ id: 'ent-side', kind: 'entrance' });
    const path = (body.paths as Array<Record<string, unknown>>)[0];
    if (!path) throw new Error('missing path');
    path.from = 'ent-side';
    const result = validateAccessSnapshot(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/does not continue/);
  });

  it('rejects borrowing another segment fact onto this segment', () => {
    const body = snapshot();
    const facts = body.facts as Array<Record<string, unknown>>;
    facts.push({
      id: 'w-other',
      subjectId: 'seg-other',
      property: 'clear_width_cm',
      value: 120,
      unit: 'cm',
      state: 'known',
      basis: 'demo',
      source: SOURCE,
      observedAt: '2026-12-08T09:00:00.000Z',
      validUntil: '2026-12-31T00:00:00.000Z',
    });
    (body.nodes as Array<{ id: string; kind: string }>).push({ id: 'jun-1', kind: 'junction' });
    (body.segments as Array<Record<string, unknown>>).push({
      id: 'seg-other',
      from: 'gal-1',
      to: 'jun-1',
      factIds: ['w-seg-main'],
    });
    (body.paths as Array<Record<string, unknown>>).push({
      id: 'p-other',
      from: 'gal-1',
      to: 'jun-1',
      segmentIds: ['seg-other'],
      factIds: [],
    });
    const result = validateAccessSnapshot(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/subject is seg-main/);
  });

  it('rejects a non-centimetre unit, NaN, and infinity', () => {
    const wrongUnit = snapshot();
    const unitFact = (wrongUnit.facts as Array<Record<string, unknown>>)[0];
    if (!unitFact) throw new Error('missing fact');
    unitFact.unit = 'in';
    expect(validateAccessSnapshot(wrongUnit).ok).toBe(false);

    const nan = snapshot();
    const nanFact = (nan.facts as Array<Record<string, unknown>>)[0];
    if (!nanFact) throw new Error('missing fact');
    nanFact.value = Number.NaN;
    expect(validateAccessSnapshot(nan).ok).toBe(false);

    const infinite = snapshot();
    const infiniteFact = (infinite.facts as Array<Record<string, unknown>>)[0];
    if (!infiniteFact) throw new Error('missing fact');
    infiniteFact.value = Number.POSITIVE_INFINITY;
    expect(validateAccessSnapshot(infinite).ok).toBe(false);
  });

  it('rejects a negative width requirement and an unknown toilet feature', () => {
    expect(validateRequirementProfile({
      ...profile,
      requirements: [{ id: 'req-width', kind: 'min_clear_width_cm', value: 0, required: true }],
    }).ok).toBe(false);
    expect(validateRequirementProfile({
      ...profile,
      requirements: [{ id: 'req-toilet', kind: 'toilet_feature', feature: 'hoist', required: true }],
    }).ok).toBe(false);
  });

  it('rejects a reversed applicability interval', () => {
    const body = snapshot();
    const width = (body.facts as Array<Record<string, unknown>>)[0];
    if (!width) throw new Error('missing fact');
    width.appliesFrom = '2026-12-10T00:00:00.000Z';
    width.appliesUntil = '2026-12-09T00:00:00.000Z';
    const result = validateAccessSnapshot(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/applicability/);
  });

  it('rejects a snapshot larger than 256 KiB', () => {
    const result = validateAccessSnapshot({ ...snapshot(), padding: 'x'.repeat(MAX_PUBLIC_SNAPSHOT_BYTES) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]).toMatch(/maximum/);
  });

  it('rejects a visit whose end is not after its start', () => {
    const result = validateRequirementProfile({
      ...profile,
      visit: { ...profile.visit, endsAt: profile.visit.startsAt },
    });
    expect(result.ok).toBe(false);
  });
});

// ── VenueEvidenceRecord tests ─────────────────────────────────────────────────

function claim(patch?: Partial<EvidenceClaim>): EvidenceClaim {
  return {
    venueId: 'ChIJN1t_tDeuEmsRUsoyG83frY4',
    branchName: 'Main Entrance',
    property: 'step_free_entrance',
    value: true,
    state: 'known',
    sourceUrl: 'https://example.com/accessibility',
    sourceType: 'official_website',
    supportingQuote: 'The main entrance is step-free.',
    retrievedAt: '2026-12-08T10:00:00.000Z',
    observedOrPublishedAt: '2026-06-01T00:00:00.000Z',
    verificationState: 'grounded_quote',
    ...patch,
  };
}

function evidenceRecord(patch?: Partial<VenueEvidenceRecord>): VenueEvidenceRecord {
  return {
    schemaVersion: '1.0',
    placeId: 'ChIJN1t_tDeuEmsRUsoyG83frY4',
    displayName: 'The Example Museum',
    formattedAddress: '1 Example Street, London, UK',
    timeZone: 'Europe/London',
    claims: [claim()],
    retrievedAt: '2026-12-08T10:00:00.000Z',
    ...patch,
  };
}

describe('VenueEvidenceRecord validation', () => {
  it('exposes correct enum arrays', () => {
    expect([...EVIDENCE_PROPERTIES]).toEqual([
      'step_free_entrance',
      'clear_width_cm',
      'accessible_toilet',
      'toilet_grab_rails',
      'lift_state',
      'lift_present',
      'accessible_parking',
      'ramp_access',
    ]);
    expect([...EVIDENCE_SOURCE_TYPES]).toEqual([
      'google_places',
      'official_website',
      'agentic_venue',
      'staff_published',
      'staff_reply_logged_by_user',
    ]);
    expect([...EVIDENCE_VERIFICATION_STATES]).toEqual([
      'unverified',
      'grounded_quote',
      'listing_flag',
      'staff_confirmed',
    ]);
    expect(evidenceClaimSchema.properties.property.enum).toEqual([...EVIDENCE_PROPERTIES]);
    expect(venueEvidenceRecordSchema.properties.schemaVersion).toMatchObject({ const: '1.0' });
  });

  it('accepts fetchStatus on an evidence record and rejects unknown values', () => {
    for (const fetchStatus of WEBSITE_FETCH_STATUSES) {
      expect(validateVenueEvidenceRecord(evidenceRecord({ fetchStatus, claims: [] })).ok).toBe(true);
    }
    expect(
      validateVenueEvidenceRecord(evidenceRecord({ fetchStatus: 'banned' as 'ok', claims: [] })).ok,
    ).toBe(false);
    expect(evidenceClaimSchema).toBeDefined();
    expect([...WEBSITE_FETCH_STATUSES]).toEqual(['ok', 'blocked_by_site', 'unreachable']);
  });

  it('accepts a valid evidence record', () => {
    expect(validateVenueEvidenceRecord(evidenceRecord()).ok).toBe(true);
  });

  it('accepts a record using venueId instead of placeId', () => {
    const record = evidenceRecord({ placeId: undefined, venueId: 'museum-example' });
    expect(validateVenueEvidenceRecord(record).ok).toBe(true);
  });

  it('rejects a record with neither venueId nor placeId', () => {
    const record = evidenceRecord({ placeId: undefined, venueId: undefined });
    const result = validateVenueEvidenceRecord(record);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/venueId or placeId/);
  });

  it('rejects an unsupported schema version', () => {
    const result = validateVenueEvidenceRecord({ ...evidenceRecord(), schemaVersion: '2.0' });
    expect(result.ok).toBe(false);
  });

  it('rejects an extra field on the record', () => {
    const result = validateVenueEvidenceRecord({ ...evidenceRecord(), unknownField: true });
    expect(result.ok).toBe(false);
  });

  it('rejects an extra field on a claim', () => {
    const result = validateVenueEvidenceRecord(evidenceRecord({ claims: [{ ...claim(), extraField: 'x' } as EvidenceClaim] }));
    expect(result.ok).toBe(false);
  });

  it('rejects a claim with an unsupported property enum', () => {
    const result = validateVenueEvidenceRecord(evidenceRecord({ claims: [claim({ property: 'accessible' as EvidenceClaim['property'] })] }));
    expect(result.ok).toBe(false);
  });

  it('rejects an invalid sourceUrl (not a URI)', () => {
    const result = validateVenueEvidenceRecord(evidenceRecord({ claims: [claim({ sourceUrl: 'not-a-uri' })] }));
    expect(result.ok).toBe(false);
  });

  it('rejects state=unknown with a non-null value', () => {
    const result = validateVenueEvidenceRecord(evidenceRecord({
      claims: [claim({ state: 'unknown', value: true })],
    }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/non-null value/);
  });

  it('accepts state=unknown with null value', () => {
    expect(validateVenueEvidenceRecord(evidenceRecord({
      claims: [claim({ state: 'unknown', value: null })],
    })).ok).toBe(true);
  });

  it('rejects an empty supportingQuote for non-google_places sources', () => {
    const result = validateVenueEvidenceRecord(evidenceRecord({
      claims: [claim({ supportingQuote: '', sourceType: 'official_website' })],
    }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/supportingQuote/);
  });

  it('allows an empty supportingQuote for google_places listing_flag', () => {
    expect(validateVenueEvidenceRecord(evidenceRecord({
      claims: [claim({ supportingQuote: '', sourceType: 'google_places', verificationState: 'listing_flag' })],
    })).ok).toBe(true);
  });

  it('rejects a google_places listing_flag that sets clear_width_cm as known', () => {
    const result = validateVenueEvidenceRecord(evidenceRecord({
      claims: [claim({
        property: 'clear_width_cm',
        value: 90,
        unit: 'cm',
        supportingQuote: '',
        sourceType: 'google_places',
        verificationState: 'listing_flag',
        state: 'known',
      })],
    }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/Google Places listing flags/);
  });

  it('rejects a google_places listing_flag that sets lift_state as known', () => {
    const result = validateVenueEvidenceRecord(evidenceRecord({
      claims: [claim({
        property: 'lift_state',
        value: 'operational',
        supportingQuote: '',
        sourceType: 'google_places',
        verificationState: 'listing_flag',
        state: 'known',
      })],
    }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/Google Places listing flags/);
  });

  it('allows a google_places listing_flag for step_free_entrance', () => {
    // step_free_entrance listing flags are allowed (they are still mapped to unknown by evaluateEvidence)
    expect(validateVenueEvidenceRecord(evidenceRecord({
      claims: [claim({
        property: 'step_free_entrance',
        value: true,
        supportingQuote: '',
        sourceType: 'google_places',
        verificationState: 'listing_flag',
        state: 'known',
      })],
    })).ok).toBe(true);
  });

  it('rejects a reversed appliesFrom/appliesUntil interval', () => {
    const result = validateVenueEvidenceRecord(evidenceRecord({
      claims: [claim({
        appliesFrom: '2026-12-10T00:00:00.000Z',
        appliesUntil: '2026-12-09T00:00:00.000Z',
      })],
    }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/reversed/);
  });

  it('preserves multiple conflicting claims without error', () => {
    const record = evidenceRecord({
      claims: [
        claim({ value: true, supportingQuote: 'Step-free main entrance.' }),
        claim({ value: false, supportingQuote: 'There is a step at the main entrance.' }),
      ],
    });
    // Both conflicting claims should be preserved — validation should pass
    expect(validateVenueEvidenceRecord(record).ok).toBe(true);
  });

  it('accepts a record with optional fields absent', () => {
    const record: VenueEvidenceRecord = {
      schemaVersion: '1.0',
      venueId: 'museum-minimal',
      displayName: 'Minimal Museum',
      formattedAddress: '1 Main St, City',
      claims: [],
      retrievedAt: '2026-12-08T10:00:00.000Z',
    };
    expect(validateVenueEvidenceRecord(record).ok).toBe(true);
  });

  it('accepts a record with attribution', () => {
    const record = evidenceRecord({
      attribution: {
        provider: 'Google Places API',
        htmlAttributions: ['<a href="https://maps.google.com">Google Maps</a>'],
      },
    });
    expect(validateVenueEvidenceRecord(record).ok).toBe(true);
  });
});
