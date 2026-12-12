import type { EvidenceClaim, RequirementProfile, VenueEvidenceRecord } from '@accessrelay/contracts';
import { describe, expect, it } from 'vitest';
import { EVIDENCE_REASON_CODES, evaluateEvidence } from './evaluate-evidence.js';

const EVAL_TIME = '2026-12-08T10:00:00.000Z';

const BASE_PROFILE: RequirementProfile = {
  schemaVersion: '1.0',
  requirements: [],
  visit: {
    startsAt: '2026-12-08T10:30:00.000Z',
    endsAt: '2026-12-08T12:00:00.000Z',
    timeZone: 'UTC',
  },
};

function profile(requirements: RequirementProfile['requirements']): RequirementProfile {
  return { ...BASE_PROFILE, requirements };
}

function baseClaim(patch?: Partial<EvidenceClaim>): EvidenceClaim {
  return {
    venueId: 'ChIJ-test',
    branchName: 'Main Entrance',
    property: 'step_free_entrance',
    value: true,
    state: 'known',
    sourceUrl: 'https://example.com/accessibility',
    sourceType: 'official_website',
    supportingQuote: 'The main entrance is step-free with no barriers.',
    retrievedAt: '2026-12-08T09:00:00.000Z',
    observedOrPublishedAt: '2026-06-01T00:00:00.000Z',
    verificationState: 'grounded_quote',
    ...patch,
  };
}

function record(claims: EvidenceClaim[], patch?: Partial<VenueEvidenceRecord>): VenueEvidenceRecord {
  return {
    schemaVersion: '1.0',
    placeId: 'ChIJ-test',
    displayName: 'Test Venue',
    formattedAddress: '1 Test Street, London',
    claims,
    retrievedAt: '2026-12-08T10:00:00.000Z',
    ...patch,
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

describe('EVIDENCE_REASON_CODES', () => {
  it('includes all expected codes', () => {
    expect(EVIDENCE_REASON_CODES).toContain('SUPPORTED');
    expect(EVIDENCE_REASON_CODES).toContain('LISTING_FLAG_ONLY');
    expect(EVIDENCE_REASON_CODES).toContain('MISSING_EVIDENCE');
    expect(EVIDENCE_REASON_CODES).toContain('CONFLICTING_FACTS');
    expect(EVIDENCE_REASON_CODES).toContain('WIDTH_BELOW_REQUIREMENT');
    expect(EVIDENCE_REASON_CODES).toContain('STEP_PRESENT');
    expect(EVIDENCE_REASON_CODES).toContain('FACILITY_UNAVAILABLE');
    expect(EVIDENCE_REASON_CODES).toContain('UNSUPPORTED_REQUIREMENT');
    expect(EVIDENCE_REASON_CODES).toContain('LISTING_REPORTS_UNAVAILABLE');
  });
});

// ── step_free requirement ─────────────────────────────────────────────────────

describe('step_free requirement', () => {
  const stepFreeReq = { id: 'req-step', kind: 'step_free' as const, required: true };

  it('meets when grounded_quote claim says step_free_entrance=true', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'step_free_entrance', value: true, verificationState: 'grounded_quote' })]),
      profile([stepFreeReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
    expect(result.checks[0]).toMatchObject({ status: 'meets', reasonCode: 'SUPPORTED' });
  });

  it('meets when staff_confirmed claim says step_free_entrance=true', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'step_free_entrance', value: true, verificationState: 'staff_confirmed' })]),
      profile([stepFreeReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
  });

  it('conflicts when grounded claim says step_free_entrance=false (step present)', () => {
    const result = evaluateEvidence(
      record([baseClaim({
        property: 'step_free_entrance',
        value: false,
        verificationState: 'grounded_quote',
        supportingQuote: 'There is a step at the main entrance.',
      })]),
      profile([stepFreeReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('conflicts');
    expect(result.checks[0]).toMatchObject({ status: 'conflicts', reasonCode: 'STEP_PRESENT' });
  });

  it('conflicts when Google Places listing reports entrance is not wheelchair accessible', () => {
    const result = evaluateEvidence(
      record([baseClaim({
        property: 'step_free_entrance',
        value: false,
        sourceType: 'google_places',
        verificationState: 'listing_flag',
        supportingQuote: '',
      })]),
      profile([stepFreeReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('conflicts');
    expect(result.checks[0]).toMatchObject({
      status: 'conflicts',
      reasonCode: 'LISTING_REPORTS_UNAVAILABLE',
    });
    expect(result.caveats.some((c) => /Google Places listing reports/i.test(c))).toBe(true);
  });

  it('is unknown (LISTING_FLAG_ONLY) when only google_places listing flag says wheelchair accessible', () => {
    const result = evaluateEvidence(
      record([baseClaim({
        property: 'step_free_entrance',
        value: true,
        sourceType: 'google_places',
        verificationState: 'listing_flag',
        supportingQuote: '',
      })]),
      profile([stepFreeReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('unknown');
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'LISTING_FLAG_ONLY' });
    expect(result.caveats.some((c) => c.includes('listing flags'))).toBe(true);
  });

  it('meets when grounded claim accompanies a listing flag', () => {
    // listing flag alone is unknown, but grounded claim elevates to meets
    const result = evaluateEvidence(
      record([
        baseClaim({ property: 'step_free_entrance', value: true, sourceType: 'google_places', verificationState: 'listing_flag', supportingQuote: '' }),
        baseClaim({ property: 'step_free_entrance', value: true, verificationState: 'grounded_quote' }),
      ]),
      profile([stepFreeReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
    expect(result.checks[0]).toMatchObject({ status: 'meets', reasonCode: 'SUPPORTED' });
  });

  it('is unknown (MISSING_EVIDENCE) when no step_free_entrance claims exist', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'accessible_toilet', value: true })]),
      profile([stepFreeReq]),
      EVAL_TIME,
    );
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'MISSING_EVIDENCE' });
  });

  it('is unknown (CONFLICTING_FACTS) when grounded claims disagree', () => {
    const result = evaluateEvidence(
      record([
        baseClaim({ property: 'step_free_entrance', value: true, verificationState: 'grounded_quote' }),
        baseClaim({ property: 'step_free_entrance', value: false, verificationState: 'grounded_quote', supportingQuote: 'Step at entrance.' }),
      ]),
      profile([stepFreeReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('unknown');
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'CONFLICTING_FACTS' });
    expect(result.caveats.some((c) => c.includes('Conflicting'))).toBe(true);
  });
});

// ── min_clear_width_cm requirement ───────────────────────────────────────────

describe('min_clear_width_cm requirement', () => {
  const widthReq = { id: 'req-width', kind: 'min_clear_width_cm' as const, value: 85, required: true };

  it('meets when grounded claim provides sufficient width', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'clear_width_cm', value: 90, unit: 'cm', verificationState: 'grounded_quote', supportingQuote: 'Doorway is 90cm wide.' })]),
      profile([widthReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
    expect(result.checks[0]).toMatchObject({ status: 'meets', reasonCode: 'SUPPORTED' });
  });

  it('meets at the exact threshold', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'clear_width_cm', value: 85, unit: 'cm', verificationState: 'grounded_quote', supportingQuote: 'Doorway is 85cm.' })]),
      profile([widthReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
  });

  it('conflicts when grounded width is below the requirement', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'clear_width_cm', value: 75, unit: 'cm', verificationState: 'grounded_quote', supportingQuote: 'Doorway is 75cm wide.' })]),
      profile([widthReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('conflicts');
    expect(result.checks[0]).toMatchObject({ status: 'conflicts', reasonCode: 'WIDTH_BELOW_REQUIREMENT' });
  });

  it('is unknown (LISTING_FLAG_ONLY) when only listing flag exists for clear_width_cm', () => {
    // Google Places listing flags must NOT establish width
    const result = evaluateEvidence(
      record([baseClaim({
        property: 'clear_width_cm',
        value: 90,
        unit: 'cm',
        sourceType: 'google_places',
        verificationState: 'listing_flag',
        supportingQuote: 'Wheelchair accessible entrance',
      })]),
      profile([widthReq]),
      EVAL_TIME,
    );
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'LISTING_FLAG_ONLY' });
  });

  it('is unknown (MISSING_EVIDENCE) when no clear_width_cm claims exist', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'step_free_entrance', value: true })]),
      profile([widthReq]),
      EVAL_TIME,
    );
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'MISSING_EVIDENCE' });
  });

  it('is unknown (CONFLICTING_FACTS) when grounded widths disagree', () => {
    const result = evaluateEvidence(
      record([
        baseClaim({ property: 'clear_width_cm', value: 90, unit: 'cm', verificationState: 'grounded_quote', supportingQuote: 'Doorway 90cm.' }),
        baseClaim({ property: 'clear_width_cm', value: 70, unit: 'cm', verificationState: 'grounded_quote', supportingQuote: 'Doorway 70cm.' }),
      ]),
      profile([widthReq]),
      EVAL_TIME,
    );
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'CONFLICTING_FACTS' });
  });
});

// ── toilet_feature requirement ────────────────────────────────────────────────

describe('toilet_feature requirement', () => {
  const toiletPresentReq = { id: 'req-toilet', kind: 'toilet_feature' as const, feature: 'present' as const, required: true };
  const grabRailsReq = { id: 'req-grab', kind: 'toilet_feature' as const, feature: 'grab_rails' as const, required: true };

  it('meets when grounded accessible_toilet=true', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'accessible_toilet', value: true, verificationState: 'grounded_quote', supportingQuote: 'Accessible toilet available.' })]),
      profile([toiletPresentReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
  });

  it('conflicts when accessible_toilet=false', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'accessible_toilet', value: false, verificationState: 'grounded_quote', supportingQuote: 'No accessible toilet.' })]),
      profile([toiletPresentReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('conflicts');
    expect(result.checks[0]).toMatchObject({ reasonCode: 'FACILITY_UNAVAILABLE' });
  });

  it('meets when grounded toilet_grab_rails=true', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'toilet_grab_rails', value: true, verificationState: 'grounded_quote', supportingQuote: 'Grab rails fitted.' })]),
      profile([grabRailsReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
  });

  it('is unknown (MISSING_EVIDENCE) when no toilet claims exist', () => {
    const result = evaluateEvidence(
      record([]),
      profile([toiletPresentReq]),
      EVAL_TIME,
    );
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'MISSING_EVIDENCE' });
  });
});

// ── unassessed requirement ────────────────────────────────────────────────────

describe('unassessed requirement', () => {
  it('is always unknown with UNSUPPORTED_REQUIREMENT', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'step_free_entrance', value: true, verificationState: 'grounded_quote' })]),
      profile([{ id: 'req-hoist', kind: 'unassessed', text: 'A hoist is required.', required: true }]),
      EVAL_TIME,
    );
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'UNSUPPORTED_REQUIREMENT' });
  });
});

// ── Three-state aggregation ───────────────────────────────────────────────────

describe('three-state aggregation', () => {
  const stepFreeReq = { id: 'req-step', kind: 'step_free' as const, required: true };
  const widthReq = { id: 'req-width', kind: 'min_clear_width_cm' as const, value: 85, required: true };

  it('any conflicts → overall conflicts', () => {
    const result = evaluateEvidence(
      record([
        baseClaim({ property: 'step_free_entrance', value: false, verificationState: 'grounded_quote', supportingQuote: 'Step at entrance.' }),
        baseClaim({ property: 'clear_width_cm', value: 90, unit: 'cm', verificationState: 'grounded_quote', supportingQuote: 'Width 90cm.' }),
      ]),
      profile([stepFreeReq, widthReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('conflicts');
  });

  it('no conflicts and any unknowns → overall unknown', () => {
    const result = evaluateEvidence(
      record([
        baseClaim({ property: 'step_free_entrance', value: true, verificationState: 'grounded_quote' }),
        // no clear_width_cm claim
      ]),
      profile([stepFreeReq, widthReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('unknown');
  });

  it('all meets → overall meets', () => {
    const result = evaluateEvidence(
      record([
        baseClaim({ property: 'step_free_entrance', value: true, verificationState: 'grounded_quote' }),
        baseClaim({ property: 'clear_width_cm', value: 90, unit: 'cm', verificationState: 'grounded_quote', supportingQuote: 'Width 90cm.' }),
      ]),
      profile([stepFreeReq, widthReq]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
  });

  it('no requirements → unknown (not meets)', () => {
    const result = evaluateEvidence(record([]), profile([]), EVAL_TIME);
    expect(result.status).toBe('unknown');
  });

  it('echoes the injected evaluationTime', () => {
    const result = evaluateEvidence(record([]), profile([]), EVAL_TIME);
    expect(result.evaluatedAt).toBe(EVAL_TIME);
  });

  it('uses venueId from placeId when venueId is absent', () => {
    const r = record([], { placeId: 'ChIJ-place', venueId: undefined });
    const result = evaluateEvidence(r, profile([]), EVAL_TIME);
    expect(result.venueId).toBe('ChIJ-place');
  });

  it('uses venueId field when present', () => {
    const r = record([], { venueId: 'museum-123', placeId: undefined });
    const result = evaluateEvidence(r, profile([]), EVAL_TIME);
    expect(result.venueId).toBe('museum-123');
  });
});

// ── claimIndices ──────────────────────────────────────────────────────────────

describe('claimIndices', () => {
  it('references the correct claim index in the record.claims array', () => {
    const claims = [
      baseClaim({ property: 'accessible_toilet', value: true, verificationState: 'grounded_quote', supportingQuote: 'Accessible toilet.' }),
      baseClaim({ property: 'step_free_entrance', value: true, verificationState: 'grounded_quote' }),
    ];
    const result = evaluateEvidence(
      record(claims),
      profile([{ id: 'req-step', kind: 'step_free', required: true }]),
      EVAL_TIME,
    );
    // step_free_entrance is at index 1
    expect(result.checks[0]?.claimIndices).toEqual([1]);
  });

  it('returns empty claimIndices when no relevant claims exist', () => {
    const result = evaluateEvidence(
      record([]),
      profile([{ id: 'req-step', kind: 'step_free', required: true }]),
      EVAL_TIME,
    );
    expect(result.checks[0]?.claimIndices).toEqual([]);
  });
});

// ── Caveats ───────────────────────────────────────────────────────────────────

describe('caveats', () => {
  it('adds a listing-flag caveat when only listing flags exist', () => {
    const result = evaluateEvidence(
      record([baseClaim({ sourceType: 'google_places', verificationState: 'listing_flag', supportingQuote: '' })]),
      profile([{ id: 'req-step', kind: 'step_free', required: true }]),
      EVAL_TIME,
    );
    expect(result.caveats.some((c) => c.includes('listing flags'))).toBe(true);
  });

  it('adds a missing-evidence caveat when evidence is absent', () => {
    const result = evaluateEvidence(
      record([]),
      profile([{ id: 'req-step', kind: 'step_free', required: true }]),
      EVAL_TIME,
    );
    expect(result.caveats.some((c) => c.includes('no published evidence'))).toBe(true);
  });

  it('adds no duplicate caveats for multiple missing checks', () => {
    const result = evaluateEvidence(
      record([]),
      profile([
        { id: 'req-step', kind: 'step_free', required: true },
        { id: 'req-width', kind: 'min_clear_width_cm', value: 85, required: true },
      ]),
      EVAL_TIME,
    );
    const missingCaveats = result.caveats.filter((c) => c.includes('no published evidence'));
    expect(missingCaveats.length).toBe(1);
  });
});
