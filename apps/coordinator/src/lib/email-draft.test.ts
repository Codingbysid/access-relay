import { describe, expect, it } from 'vitest';
import { evaluateEvidence } from '@accessrelay/access-engine';
import type { EvidenceClaim, VenueEvidenceRecord } from '@accessrelay/contracts';
import { generateEmailBody, reconcileDraft, regenerateDraft } from './email-draft.js';
import { buildProfileForStop } from './needs-profile.js';
import type { PlannerNeed, PlannerStop, StopEmailDraft } from '../types.js';
import type { EvidenceAssessment } from '@accessrelay/access-engine';

const stop: PlannerStop = {
  id: 's1',
  label: 'IME',
  officialWebsiteUrl: 'https://indianmusicexperience.org/',
  useOfficialWebsite: false,
};

const needs: PlannerNeed[] = [
  { id: 'need-step', kind: 'step_free', level: 'required' },
  { id: 'need-width', kind: 'min_clear_width_cm', level: 'required', value: 85 },
  { id: 'need-other', kind: 'unassessed', level: 'preference', text: 'Need level drop-off near entrance (CANARY_PRIVATE_85CM)' },
];

const assessment: EvidenceAssessment = {
  venueId: 'ime',
  evaluatedAt: '2026-12-12T00:00:00.000Z',
  status: 'unknown',
  checks: [
    { requirementId: 'need-step', status: 'unknown', reasonCode: 'MISSING_EVIDENCE', claimIndices: [] },
    { requirementId: 'need-width', status: 'unknown', reasonCode: 'MISSING_EVIDENCE', claimIndices: [] },
    { requirementId: 'need-other', status: 'unknown', reasonCode: 'UNSUPPORTED_REQUIREMENT', claimIndices: [] },
  ],
  caveats: [],
};

const result = {
  status: 'success' as const,
  assessment,
  contactEmail: 'specialprojects@indianmusicexpereice.org',
};

describe('generateEmailBody privacy', () => {
  it('omits canary notes and 85 cm when opt-in is off', () => {
    const body = generateEmailBody(stop, result, needs, false);
    expect(body).not.toContain('CANARY_PRIVATE_85CM');
    expect(body).not.toContain('85 cm');
    expect(body).toContain('Minimum clear doorway width');
  });

  it('includes canary and 85 cm once when opt-in is on', () => {
    const body = generateEmailBody(stop, result, needs, true);
    expect(body).toContain('CANARY_PRIVATE_85CM');
    expect(body).toContain('85 cm');
    expect(body).not.toMatch(/For context, the access features I require are/);
    expect(body.match(/85 cm/g)?.length).toBe(1);
    expect(body.match(/CANARY_PRIVATE_85CM/g)?.length).toBe(1);
  });
});

describe('IME audit regression: overstated website wording', () => {
  const quotes = {
    galleries: 'all galleries are wheelchair accessible',
    lift: 'All floors are accessible via lift and all galleries are wheelchair accessible',
    restrooms: 'All restrooms are suited for children with additional needs',
    parking: 'designated parking for parents of children with additional needs',
  };

  function claim(property: EvidenceClaim['property'], supportingQuote: string): EvidenceClaim {
    return {
      venueId: 'ime',
      branchName: 'IME',
      property,
      value: true,
      state: 'known',
      sourceUrl: 'https://indianmusicexperience.org/accessibility/',
      sourceType: 'official_website',
      supportingQuote,
      retrievedAt: '2026-12-12T00:00:00.000Z',
      observedOrPublishedAt: null,
      verificationState: 'grounded_quote',
    };
  }

  const record: VenueEvidenceRecord = {
    schemaVersion: '1.0',
    displayName: 'IME',
    formattedAddress: 'Bengaluru',
    retrievedAt: '2026-12-12T00:00:00.000Z',
    // What a naive extractor used to emit for the four live sentences.
    claims: [
      claim('step_free_entrance', quotes.galleries),
      claim('lift_state', quotes.lift),
      claim('accessible_toilet', quotes.restrooms),
      claim('accessible_parking', quotes.parking),
      claim('lift_present', quotes.lift),
    ],
  };

  const allNeeds: PlannerNeed[] = [
    { id: 'need-step', kind: 'step_free', level: 'required' },
    { id: 'need-width', kind: 'min_clear_width_cm', level: 'required', value: 85 },
    { id: 'need-toilet', kind: 'toilet', level: 'required', feature: 'present' },
    { id: 'need-lift', kind: 'lift', level: 'required' },
    { id: 'need-parking', kind: 'parking', level: 'preference' },
  ];

  it('produces no false meets and the default email still asks every open question', () => {
    const profile = buildProfileForStop(allNeeds, {
      stopId: 's1',
      date: '2026-12-13',
      startTime: '11:00',
      endTime: '13:30',
      timeZone: 'Asia/Kolkata',
    });
    const assessment = evaluateEvidence(record, profile, '2026-12-12T09:00:00.000Z');
    expect(assessment.checks.some((c) => c.status === 'meets')).toBe(false);

    const body = generateEmailBody(stop, { status: 'success', assessment, contactEmail: null }, allNeeds, false);
    expect(body).toMatch(/Step-free access at the entrance/);
    expect(body).toMatch(/Minimum clear doorway width/);
    expect(body).toMatch(/Wheelchair-accessible toilet/);
    expect(body).toMatch(/lift is working on the day of my visit/);
    expect(body).toMatch(/Accessible \/ disabled parking/);
    expect(body).not.toMatch(/Blue Badge/);
    expect(body).not.toContain('85 cm');
  });

  it('keeps Blue Badge wording only when the venue address is in the UK', () => {
    const ukStop: PlannerStop = { ...stop, label: 'Tate Modern', address: 'Bankside, London, UK' };
    const profile = buildProfileForStop(allNeeds, {
      stopId: 's1',
      date: '2026-12-13',
      startTime: '11:00',
      endTime: '13:30',
      timeZone: 'Europe/London',
    });
    const assessment = evaluateEvidence(record, profile, '2026-12-12T09:00:00.000Z');
    const body = generateEmailBody(ukStop, { status: 'success', assessment, contactEmail: null }, allNeeds, false);
    expect(body).toMatch(/Wheelchair-accessible \(Blue Badge or equivalent\) parking/);
  });
});

describe('reconcileDraft', () => {
  const generated: StopEmailDraft = {
    stopId: 's1',
    to: 'a@venue.org',
    subject: 'Subject',
    body: 'v1',
    includeRequirements: false,
  };

  it('adopts the generated draft when none exists', () => {
    const r = reconcileDraft(undefined, generated, 'v1');
    expect(r.draft.body).toBe('v1');
    expect(r.draft.generatedBody).toBe('v1');
    expect(r.outdated).toBe(false);
  });

  it('follows new suggestions while the draft is unedited', () => {
    const existing = { ...generated, generatedBody: 'v1' };
    const r = reconcileDraft(existing, generated, 'v2');
    expect(r.draft.body).toBe('v2');
    expect(r.draft.generatedBody).toBe('v2');
    expect(r.edited).toBe(false);
  });

  it('never overwrites manual edits, and flags the draft as outdated', () => {
    const existing = { ...generated, body: 'my own words', generatedBody: 'v1', to: 'typed@x.org' };
    const r = reconcileDraft(existing, generated, 'v2');
    expect(r.draft.body).toBe('my own words');
    expect(r.draft.to).toBe('typed@x.org');
    expect(r.edited).toBe(true);
    expect(r.outdated).toBe(true);
  });

  it('is not outdated when edited text has no newer suggestion', () => {
    const existing = { ...generated, body: 'my own words', generatedBody: 'v1' };
    expect(reconcileDraft(existing, generated, 'v1').outdated).toBe(false);
  });

  it('regenerate is an explicit replacement', () => {
    const existing = { ...generated, body: 'my own words', generatedBody: 'v1' };
    expect(regenerateDraft(existing, 'v2').body).toBe('v2');
  });
});
