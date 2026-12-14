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

// ── Strict wording: the four live IME sentences must never produce `meets` ─────

describe('overstated website wording', () => {
  const IME = {
    galleries: 'all galleries are wheelchair accessible',
    lift: 'All floors are accessible via lift and all galleries are wheelchair accessible',
    restrooms: 'All restrooms are suited for children with additional needs',
    parking: 'designated parking for parents of children with additional needs',
  } as const;

  const imeClaims: EvidenceClaim[] = [
    baseClaim({ property: 'step_free_entrance', supportingQuote: IME.galleries }),
    baseClaim({ property: 'lift_state', supportingQuote: IME.lift }),
    baseClaim({ property: 'accessible_toilet', supportingQuote: IME.restrooms }),
    baseClaim({ property: 'accessible_parking', supportingQuote: IME.parking }),
  ];

  const imeProfile = profile([
    { id: 'req-step', kind: 'step_free', required: true },
    { id: 'req-wc', kind: 'toilet_feature', feature: 'present', required: true },
    { id: 'req-lift', kind: 'unassessed', text: 'Lift access', facility: 'lift', required: true },
    { id: 'req-park', kind: 'unassessed', text: 'Accessible parking', facility: 'parking', required: true },
  ]);

  it('keeps every IME requirement unknown (never meets)', () => {
    const result = evaluateEvidence(record(imeClaims), imeProfile, EVAL_TIME);
    expect(result.status).toBe('unknown');
    for (const check of result.checks) {
      expect(check.status).toBe('unknown');
      expect(check.reasonCode).toBe('CLAIM_NOT_SPECIFIC');
    }
    expect(result.caveats.join(' ')).toMatch(/too general/i);
  });

  it.each([
    ['step_free_entrance', IME.galleries, { id: 'r', kind: 'step_free' as const, required: true }],
    ['accessible_toilet', IME.restrooms, { id: 'r', kind: 'toilet_feature' as const, feature: 'present' as const, required: true }],
    ['accessible_parking', IME.parking, { id: 'r', kind: 'unassessed' as const, text: 'Accessible parking', facility: 'parking' as const, required: true }],
    ['lift_state', IME.lift, { id: 'r', kind: 'unassessed' as const, text: 'Lift access', facility: 'lift' as const, required: true }],
  ] as const)('%s is not confirmed by "%s"', (property, quote, requirement) => {
    const result = evaluateEvidence(
      record([baseClaim({ property, supportingQuote: quote })]),
      profile([requirement]),
      EVAL_TIME,
    );
    expect(result.checks[0]?.status).toBe('unknown');
  });

  it('accepts explicit entrance, wheelchair toilet and wheelchair parking wording', () => {
    const result = evaluateEvidence(
      record([
        baseClaim({ property: 'step_free_entrance', supportingQuote: 'The main entrance is step-free.' }),
        baseClaim({ property: 'accessible_toilet', supportingQuote: 'A wheelchair accessible toilet is on the ground floor.' }),
        baseClaim({ property: 'accessible_parking', supportingQuote: 'Blue Badge parking is available at the front.' }),
      ]),
      profile([
        { id: 'req-step', kind: 'step_free', required: true },
        { id: 'req-wc', kind: 'toilet_feature', feature: 'present', required: true },
        { id: 'req-park', kind: 'unassessed', text: 'Accessible parking', facility: 'parking', required: true },
      ]),
      EVAL_TIME,
    );
    expect(result.status).toBe('meets');
  });

  it('only confirms lift operation from a dated operating status', () => {
    const undated = evaluateEvidence(
      record([
        baseClaim({
          property: 'lift_state',
          supportingQuote: 'The lift is working today.',
          observedOrPublishedAt: null,
        }),
      ]),
      profile([{ id: 'req-lift', kind: 'unassessed', text: 'Lift access', facility: 'lift', required: true }]),
      EVAL_TIME,
    );
    expect(undated.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'CLAIM_NOT_SPECIFIC' });

    const dated = evaluateEvidence(
      record([
        baseClaim({
          property: 'lift_state',
          supportingQuote: 'The lift is working today.',
          observedOrPublishedAt: '2026-12-08T08:00:00.000Z',
        }),
      ]),
      profile([{ id: 'req-lift', kind: 'unassessed', text: 'Lift access', facility: 'lift', required: true }]),
      EVAL_TIME,
    );
    expect(dated.checks[0]).toMatchObject({ status: 'meets', reasonCode: 'SUPPORTED' });
  });

  it('notes that a lift exists without confirming it works', () => {
    const result = evaluateEvidence(
      record([baseClaim({ property: 'lift_present', supportingQuote: IME.lift })]),
      profile([{ id: 'req-lift', kind: 'unassessed', text: 'Lift access', facility: 'lift', required: true }]),
      EVAL_TIME,
    );
    expect(result.checks[0]?.status).toBe('unknown');
    expect(result.caveats.join(' ')).toMatch(/operating on your visit day/i);
  });

  it('lift_present: true with unknown lift_state is LIFT_PRESENT_UNCONFIRMED (unknown, quoting the lift claim), never MISSING_EVIDENCE', () => {
    const lift = baseClaim({ property: 'lift_present', supportingQuote: IME.lift });
    const unknownLiftState = baseClaim({
      property: 'lift_state',
      value: null,
      state: 'unknown',
      supportingQuote: 'Lift status is not stated.',
    });
    const result = evaluateEvidence(
      record([lift, unknownLiftState]),
      profile([{ id: 'req-lift', kind: 'unassessed', text: 'Lift access', facility: 'lift', required: true }]),
      EVAL_TIME,
    );
    expect(result.checks[0]).toEqual({
      requirementId: 'req-lift',
      status: 'unknown',
      reasonCode: 'LIFT_PRESENT_UNCONFIRMED',
      claimIndices: [0],
    });
    expect(result.status).toBe('unknown');
    expect(EVIDENCE_REASON_CODES).toContain('LIFT_PRESENT_UNCONFIRMED');
  });

  it('does not use lift_present from a listing flag or when lift_state is known', () => {
    const listing = evaluateEvidence(
      record([baseClaim({ property: 'lift_present', verificationState: 'listing_flag', sourceType: 'google_places', supportingQuote: '' })]),
      profile([{ id: 'req-lift', kind: 'unassessed', text: 'Lift access', facility: 'lift', required: true }]),
      EVAL_TIME,
    );
    expect(listing.checks[0]?.reasonCode).toBe('MISSING_EVIDENCE');

    const known = evaluateEvidence(
      record([
        baseClaim({ property: 'lift_present', supportingQuote: IME.lift }),
        baseClaim({ property: 'lift_state', supportingQuote: 'The lift is working today.', observedOrPublishedAt: '2026-12-08T08:00:00.000Z' }),
      ]),
      profile([{ id: 'req-lift', kind: 'unassessed', text: 'Lift access', facility: 'lift', required: true }]),
      EVAL_TIME,
    );
    expect(known.checks[0]).toMatchObject({ status: 'meets', reasonCode: 'SUPPORTED' });
    expect(known.caveats.join(' ')).not.toMatch(/operating on your visit day/i);
  });

  it('never keyword-matches free-text notes against lift, parking or ramp evidence', () => {
    const result = evaluateEvidence(
      record([
        baseClaim({ property: 'lift_state', supportingQuote: 'The lift is working today.', observedOrPublishedAt: '2026-12-08T08:00:00.000Z' }),
        baseClaim({ property: 'accessible_parking', supportingQuote: 'Blue Badge parking is available.' }),
      ]),
      profile([
        { id: 'note-1', kind: 'unassessed', text: 'I need a lift and parking close to the door', required: true },
      ]),
      EVAL_TIME,
    );
    expect(result.checks[0]).toMatchObject({ status: 'unknown', reasonCode: 'UNSUPPORTED_REQUIREMENT' });
  });
});
