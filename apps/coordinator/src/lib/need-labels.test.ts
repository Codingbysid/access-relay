import { describe, expect, it } from 'vitest';
import { evaluateEvidence } from '@accessrelay/access-engine';
import type { EvidenceClaim, VenueEvidenceRecord } from '@accessrelay/contracts';
import { LIFT_PRESENT_UNCONFIRMED_TEXT, reasonPlainEnglish, sourceLabel } from './need-labels.js';
import { buildProfileForStop } from './needs-profile.js';
import type { PlannerNeed, StopVisit } from '../types.js';

const NOW = '2026-12-12T09:00:00.000Z';
const visit: StopVisit = { stopId: 's1', date: '2026-12-13', startTime: '10:00', endTime: '12:00', timeZone: 'UTC' };
const liftNeed: PlannerNeed = { id: 'need-lift', kind: 'lift', level: 'required' };

function claim(patch: Partial<EvidenceClaim>): EvidenceClaim {
  return {
    venueId: 'm',
    branchName: 'Museum',
    property: 'lift_present',
    value: true,
    state: 'known',
    sourceUrl: 'https://m.example/access',
    sourceType: 'official_website',
    supportingQuote: 'Lifts serve every floor.',
    retrievedAt: NOW,
    observedOrPublishedAt: null,
    verificationState: 'grounded_quote',
    ...patch,
  };
}

function record(claims: EvidenceClaim[]): VenueEvidenceRecord {
  return { schemaVersion: '1.0', displayName: 'Museum', formattedAddress: 'x', retrievedAt: NOW, claims };
}

describe('lift messaging', () => {
  it('lift_present: true with lift_state unknown never says "no published information found"', () => {
    const rec = record([
      claim({}),
      claim({ property: 'lift_state', value: null, state: 'unknown', supportingQuote: 'Not stated.' }),
    ]);
    const assessment = evaluateEvidence(rec, buildProfileForStop([liftNeed], visit), NOW);
    const text = reasonPlainEnglish(assessment.checks[0], liftNeed, rec.claims);
    expect(text).toBe(
      'Lift reported on official website (quoted below) — live visit-day operation still needs confirmation.',
    );
    expect(text).toBe(LIFT_PRESENT_UNCONFIRMED_TEXT);
    expect(text).not.toMatch(/no published information/i);
    expect(assessment.status).toBe('unknown');
  });

  it('still says no published information when the website says nothing about a lift', () => {
    const assessment = evaluateEvidence(record([]), buildProfileForStop([liftNeed], visit), NOW);
    expect(reasonPlainEnglish(assessment.checks[0], liftNeed)).toMatch(/no published information/i);
  });
});

describe('staff reply labels', () => {
  it('badges staff replies as logged locally', () => {
    expect(sourceLabel('staff_reply_logged_by_user')).toBe('Staff reply (logged locally)');
  });
});
