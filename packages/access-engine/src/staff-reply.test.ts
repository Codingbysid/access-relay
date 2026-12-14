import type { RequirementProfile, StaffReplyLog, VenueEvidenceRecord } from '@accessrelay/contracts';
import { describe, expect, it } from 'vitest';
import { evaluateEvidence } from './evaluate-evidence.js';
import {
  normalizeStaffReplyExcerpt,
  staffReplyDateToInstant,
  staffReplyToClaims,
  validateStaffReplyLog,
} from './staff-reply.js';

const EVAL_TIME = '2026-12-14T10:00:00.000Z';
const venue = { venueId: 'v1', branchName: 'Museum', sourceUrl: 'https://m.example/' };

function log(patch?: Partial<StaffReplyLog>): StaffReplyLog {
  return {
    id: 'r1',
    stopId: 's1',
    replyDate: '2026-12-13',
    excerpt: 'Hi,\n\nYes, our   front door is 92 cm wide and the lift is working.\n\nThanks',
    loggedAt: '2026-12-14T09:00:00.000Z',
    facts: { step_free_entrance: true, clear_width_cm: 92, lift_state: true },
    ...patch,
  };
}

const profile = (requirements: RequirementProfile['requirements']): RequirementProfile => ({
  schemaVersion: '1.0',
  requirements,
  visit: { startsAt: '2026-12-15T10:00:00.000Z', endsAt: '2026-12-15T12:00:00.000Z', timeZone: 'UTC' },
});
const record = (claims: VenueEvidenceRecord['claims']): VenueEvidenceRecord => ({
  schemaVersion: '1.0',
  displayName: 'Museum',
  formattedAddress: 'x',
  claims,
  retrievedAt: EVAL_TIME,
});

describe('staffReplyToClaims', () => {
  it('creates one staff_reply_logged_by_user claim per confirmed fact with the quote and reply date', () => {
    const claims = staffReplyToClaims(log(), venue);
    expect(claims.map((c) => c.property)).toEqual(['step_free_entrance', 'clear_width_cm', 'lift_state']);
    for (const claim of claims) {
      expect(claim).toMatchObject({
        sourceType: 'staff_reply_logged_by_user',
        verificationState: 'staff_confirmed',
        state: 'known',
        observedOrPublishedAt: '2026-12-13T00:00:00.000Z',
        retrievedAt: '2026-12-14T09:00:00.000Z',
        supportingQuote: 'Hi, Yes, our front door is 92 cm wide and the lift is working. Thanks',
      });
    }
    expect(claims[1]).toMatchObject({ value: 92, unit: 'cm' });
  });

  it('returns nothing for an invalid or corrupted log', () => {
    expect(staffReplyToClaims(log({ excerpt: '   ' }), venue)).toEqual([]);
    expect(staffReplyToClaims(log({ replyDate: 'yesterday' }), venue)).toEqual([]);
    expect(staffReplyToClaims(log({ loggedAt: 'nope' }), venue)).toEqual([]);
    expect(staffReplyToClaims(log({ facts: { clear_width_cm: Number.NaN } }), venue)).toEqual([]);
  });

  it('moves a Needs confirmation stop to Meets and Conflicts through evaluateEvidence', () => {
    const reqs = profile([
      { id: 'step', kind: 'step_free', required: true },
      { id: 'width', kind: 'min_clear_width_cm', value: 90, required: true },
      { id: 'lift', kind: 'unassessed', text: 'Lift access', facility: 'lift', required: true },
    ]);
    expect(evaluateEvidence(record([]), reqs, EVAL_TIME).status).toBe('unknown');

    const meets = evaluateEvidence(record(staffReplyToClaims(log(), venue)), reqs, EVAL_TIME);
    expect(meets.status).toBe('meets');

    const narrow = evaluateEvidence(
      record(staffReplyToClaims(log({ facts: { step_free_entrance: true, clear_width_cm: 80, lift_state: true } }), venue)),
      reqs,
      EVAL_TIME,
    );
    expect(narrow.status).toBe('conflicts');
    expect(narrow.checks.find((c) => c.requirementId === 'width')?.reasonCode).toBe('WIDTH_BELOW_REQUIREMENT');

    const liftDown = evaluateEvidence(
      record(staffReplyToClaims(log({ facts: { step_free_entrance: true, clear_width_cm: 95, lift_state: false } }), venue)),
      reqs,
      EVAL_TIME,
    );
    expect(liftDown.checks.find((c) => c.requirementId === 'lift')).toMatchObject({
      status: 'conflicts',
      reasonCode: 'FACILITY_UNAVAILABLE',
    });
  });
});

describe('validateStaffReplyLog', () => {
  it('accepts a complete log and rejects missing parts', () => {
    expect(validateStaffReplyLog(log(), '2026-12-14')).toEqual({ ok: true });
    const bad = validateStaffReplyLog(log({ excerpt: '', facts: {}, replyDate: '2026-12-20' }), '2026-12-14');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors).toHaveLength(3);
  });

  it('bounds the width and requires Yes/No booleans', () => {
    const res = validateStaffReplyLog(log({ facts: { clear_width_cm: 5, accessible_toilet: 'yes' as unknown as boolean } }), '2026-12-14');
    expect(res.ok).toBe(false);
  });

  it('helpers normalise whitespace and dates', () => {
    expect(normalizeStaffReplyExcerpt('  a \n b ')).toBe('a b');
    expect(normalizeStaffReplyExcerpt('x'.repeat(3000))).toHaveLength(2000);
    expect(staffReplyDateToInstant('2026-02-31')).toBeNull();
    expect(staffReplyDateToInstant('2026-12-13')).toBe('2026-12-13T00:00:00.000Z');
  });
});
