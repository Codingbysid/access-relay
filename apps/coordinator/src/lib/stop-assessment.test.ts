import { describe, expect, it } from 'vitest';
import type { EvidenceClaim, StaffReplyLog, VenueEvidenceRecord } from '@accessrelay/contracts';
import { reasonPlainEnglish, sourceLabel } from './need-labels.js';
import { mergePlacesClaims } from './places-evidence.js';
import { buildEvidenceRecord } from './research-api.js';
import {
  assessStop,
  brandWideCaveat,
  deriveAssessments,
  researchedForStop,
  staleReasonsFor,
  type StoredSuccess,
} from './stop-assessment.js';
import type { PlannerNeed, PlannerStop, StopVisit } from '../types.js';

const stop: PlannerStop = {
  id: 's1',
  label: 'Museum',
  placeId: 'place-1',
  officialWebsiteUrl: 'https://museum.example/visit',
  useOfficialWebsite: false,
};
const visit: StopVisit = {
  stopId: 's1',
  date: '2026-12-13',
  startTime: '10:00',
  endTime: '12:00',
  timeZone: 'UTC',
};
const NOW = '2026-12-12T09:00:00.000Z';

function claim(
  property: EvidenceClaim['property'],
  value: EvidenceClaim['value'],
  supportingQuote: string,
): EvidenceClaim {
  return {
    venueId: 'museum',
    branchName: 'Museum',
    property,
    value,
    state: 'known',
    sourceUrl: 'https://museum.example/access',
    sourceType: 'official_website',
    supportingQuote,
    retrievedAt: NOW,
    observedOrPublishedAt: null,
    verificationState: 'grounded_quote',
  };
}

const record: VenueEvidenceRecord = {
  schemaVersion: '1.0',
  displayName: 'Museum',
  formattedAddress: 'Somewhere',
  retrievedAt: NOW,
  claims: [claim('step_free_entrance', true, 'The main entrance is step-free.')],
};

function result(over: Partial<StoredSuccess> = {}): StoredSuccess {
  return {
    status: 'success',
    record,
    researchedFor: researchedForStop(stop, visit),
    ...over,
  };
}

const stepNeed = (level: PlannerNeed['level']): PlannerNeed => ({ id: 'need-step', kind: 'step_free', level });

describe('derived per-stop assessments', () => {
  it('updates immediately when a need is edited after research', () => {
    const before = assessStop({ stop, result: result(), needs: [stepNeed('required')], visit, evaluationTime: NOW });
    expect(before.assessment.checks.find((c) => c.requirementId === 'need-step')?.status).toBe('meets');

    const widthNeed: PlannerNeed = { id: 'need-width', kind: 'min_clear_width_cm', level: 'required', value: 90 };
    const after = assessStop({
      stop,
      result: result(),
      needs: [stepNeed('required'), widthNeed],
      visit,
      evaluationTime: NOW,
    });
    expect(after.assessment.checks.some((c) => c.requirementId === 'need-width')).toBe(true);
    expect(after.assessment.status).not.toBe('meets');
  });

  it('flags evidence for refresh when the visit date changes, without hiding the result', () => {
    const moved = { ...visit, date: '2026-12-20' };
    const view = assessStop({ stop, result: result(), needs: [stepNeed('required')], visit: moved, evaluationTime: NOW });
    expect(view.needsRefresh).toBe(true);
    expect(view.staleReasons[0]).toMatch(/visit date changed/i);
    expect(view.assessment.caveats.some((c) => c.startsWith('Refresh needed:'))).toBe(true);
  });

  it('flags a different branch or website', () => {
    const reasons = staleReasonsFor(researchedForStop(stop, visit), {
      ...researchedForStop(stop, visit),
      placeId: 'place-2',
    });
    expect(reasons.join(' ')).toMatch(/venue or branch changed/);
  });

  it('does not flag stale when nothing changed or research predates tracking', () => {
    expect(assessStop({ stop, result: result(), needs: [stepNeed('required')], visit, evaluationTime: NOW }).needsRefresh).toBe(false);
    expect(
      assessStop({ stop, result: result({ researchedFor: undefined }), needs: [stepNeed('required')], visit, evaluationTime: NOW })
        .needsRefresh,
    ).toBe(false);
  });

  it('never keyword-matches free-text notes against evidence', () => {
    const note: PlannerNeed = { id: 'need-other', kind: 'unassessed', level: 'required', text: 'step-free entrance' };
    const view = assessStop({ stop, result: result(), needs: [note], visit, evaluationTime: NOW });
    const check = view.assessment.checks.find((c) => c.requirementId === 'need-other');
    expect(check?.status).toBe('unknown');
    expect(check?.reasonCode).toBe('UNSUPPORTED_REQUIREMENT');
  });

  it('derives only for successful stops and finds the visit by stop id', () => {
    const out = deriveAssessments({
      stops: [stop, { ...stop, id: 's2' }],
      stopVisits: [{ ...visit, stopId: 's2' }, visit],
      needs: [stepNeed('required')],
      researchResults: { s1: result(), s2: { status: 'error' } },
      evaluationTime: NOW,
    });
    expect(Object.keys(out)).toEqual(['s1']);
    expect(out.s1?.needsRefresh).toBe(false);
  });

  it('shows the nuanced lift message, not "no published information", when only lift_present is known', () => {
    const liftNeed: PlannerNeed = { id: 'need-lift', kind: 'lift', level: 'required' };
    const withLift: StoredSuccess = {
      ...result(),
      record: {
        ...record,
        claims: [
          claim('lift_present', true, 'A lift serves all floors of the museum.'),
          { ...claim('lift_state', null, 'Lift status is not stated.'), state: 'unknown' },
        ],
      },
    };
    const view = assessStop({ stop, result: withLift, needs: [liftNeed], visit, evaluationTime: NOW });
    const check = view.assessment.checks[0];
    expect(check).toMatchObject({ status: 'unknown', reasonCode: 'LIFT_PRESENT_UNCONFIRMED', claimIndices: [0] });
    expect(view.assessment.status).toBe('unknown');
    const text = reasonPlainEnglish(check, liftNeed, view.claims);
    expect(text).toBe(
      'Lift reported on official website (quoted below) — live visit-day operation still needs confirmation.',
    );
    expect(text).not.toMatch(/no published information/i);
    expect(view.claims[check?.claimIndices[0] ?? -1]?.supportingQuote).toBe('A lift serves all floors of the museum.');
  });

  describe('logged staff replies', () => {
    const needsAll: PlannerNeed[] = [
      { id: 'need-step', kind: 'step_free', level: 'required' },
      { id: 'need-width', kind: 'min_clear_width_cm', level: 'required', value: 90 },
      { id: 'need-lift', kind: 'lift', level: 'required' },
    ];
    const empty: StoredSuccess = { ...result(), record: { ...record, claims: [] } };
    const reply = (facts: StaffReplyLog['facts']): StaffReplyLog => ({
      id: 'r1',
      stopId: 's1',
      replyDate: '2026-12-11',
      excerpt: 'Our entrance is level, the doors are 95 cm wide and the lift is in service.',
      loggedAt: '2026-12-12T08:00:00.000Z',
      facts,
    });

    it('transitions Needs confirmation to Meets and to Conflicts without touching the stored record', () => {
      const before = assessStop({ stop, result: empty, needs: needsAll, visit, evaluationTime: NOW });
      expect(before.assessment.status).toBe('unknown');

      const meets = assessStop({
        stop,
        result: empty,
        needs: needsAll,
        visit,
        evaluationTime: NOW,
        staffReplies: [reply({ step_free_entrance: true, clear_width_cm: 95, lift_state: true })],
      });
      expect(meets.assessment.status).toBe('meets');
      expect(meets.claims.every((c) => c.sourceType === 'staff_reply_logged_by_user')).toBe(true);
      expect(sourceLabel('staff_reply_logged_by_user')).toBe('Staff reply (logged locally)');
      expect(reasonPlainEnglish(meets.assessment.checks[0], needsAll[0]!, meets.claims)).toMatch(/staff reply you logged/i);
      expect(empty.record.claims).toHaveLength(0);

      const conflicts = assessStop({
        stop,
        result: empty,
        needs: needsAll,
        visit,
        evaluationTime: NOW,
        staffReplies: [reply({ step_free_entrance: true, clear_width_cm: 80, lift_state: true })],
      });
      expect(conflicts.assessment.status).toBe('conflicts');
    });

    it('ignores replies for other stops and flows through deriveAssessments', () => {
      const other = { ...reply({ step_free_entrance: false }), stopId: 's2' };
      const out = deriveAssessments({
        stops: [stop],
        stopVisits: [visit],
        needs: [needsAll[0]!],
        researchResults: { s1: empty },
        evaluationTime: NOW,
        staffReplies: [other, reply({ step_free_entrance: true })],
      });
      expect(out.s1?.assessment.status).toBe('meets');
    });
  });

  describe('blocked or unreachable venue websites', () => {
    const needsAll: PlannerNeed[] = [
      { id: 'need-step', kind: 'step_free', level: 'required' },
      { id: 'need-width', kind: 'min_clear_width_cm', level: 'required', value: 85 },
      { id: 'need-lift', kind: 'lift', level: 'required' },
    ];
    const blockedResult = (fetchStatus: 'blocked_by_site' | 'unreachable'): StoredSuccess => ({
      status: 'success',
      record: buildEvidenceRecord(stop, {
        schemaVersion: '1.0',
        officialWebsiteUrl: 'https://museum.example/visit',
        pagesFetched: [],
        claims: [],
        contactEmail: null,
        contactPageUrl: null,
        extractionMode: 'none',
        warnings: ['blocked'],
        emailDomainMatchesWebsite: null,
        fetchStatus,
        retrievedAt: NOW,
      }),
      researchedFor: researchedForStop(stop, visit),
    });

    it.each(['blocked_by_site', 'unreachable'] as const)(
      '%s still evaluates every need as an honest Needs confirmation',
      (fetchStatus) => {
        const stored = blockedResult(fetchStatus);
        expect(stored.record.fetchStatus).toBe(fetchStatus);
        expect(stored.record.retrievedAt).toBe(NOW);
        const view = assessStop({ stop, result: stored, needs: needsAll, visit, evaluationTime: NOW });
        expect(view.fetchStatus).toBe(fetchStatus);
        expect(view.assessment.status).toBe('unknown');
        expect(view.assessment.checks).toHaveLength(3);
        for (const [i, check] of view.assessment.checks.entries()) {
          expect(check.status).toBe('unknown');
          const text = reasonPlainEnglish(check, needsAll[i]!, view.claims, view.fetchStatus);
          expect(text).toMatch(/^Not checked — the venue website could not be read automatically/);
          expect(text).not.toMatch(/no published information/i);
        }
      },
    );

    it('combines the empty record with Google Places flags and local staff replies', () => {
      const places: PlannerStop = {
        ...stop,
        accessibilityOptions: {
          wheelchairAccessibleParking: null,
          wheelchairAccessibleEntrance: false,
          wheelchairAccessibleRestroom: null,
          wheelchairAccessibleSeating: null,
        },
      };
      const stored: StoredSuccess = {
        ...blockedResult('blocked_by_site'),
        record: mergePlacesClaims(blockedResult('blocked_by_site').record, places),
      };
      const conflicts = assessStop({ stop: places, result: stored, needs: needsAll, visit, evaluationTime: NOW });
      expect(conflicts.assessment.checks.find((c) => c.requirementId === 'need-step')).toMatchObject({
        status: 'conflicts',
        reasonCode: 'LISTING_REPORTS_UNAVAILABLE',
      });
      expect(conflicts.assessment.status).toBe('conflicts');

      const staff = assessStop({
        stop,
        result: blockedResult('blocked_by_site'),
        needs: [needsAll[0]!],
        visit,
        evaluationTime: NOW,
        staffReplies: [
          {
            id: 'r1',
            stopId: 's1',
            replyDate: '2026-12-11',
            excerpt: 'Our entrance is step-free.',
            loggedAt: NOW,
            facts: { step_free_entrance: true },
          },
        ],
      });
      expect(staff.assessment.status).toBe('meets');
      expect(staff.fetchStatus).toBe('blocked_by_site');
    });

    it('treats an absent or ok fetchStatus as ok', () => {
      expect(assessStop({ stop, result: result(), needs: [stepNeed('required')], visit, evaluationTime: NOW }).fetchStatus).toBe('ok');
    });
  });

  describe('brand-wide homepage caveat', () => {
    it('adds the caveat exactly once so exports keep it and Step 4 can hide its duplicate', () => {
      const view = assessStop({
        stop: { ...stop, websiteIsBrandWide: true },
        result: result(),
        needs: [stepNeed('required')],
        visit,
        evaluationTime: NOW,
      });
      expect(view.assessment.caveats.filter((c) => c === brandWideCaveat('Museum'))).toHaveLength(1);
      const plain = assessStop({ stop, result: result(), needs: [stepNeed('required')], visit, evaluationTime: NOW });
      expect(plain.assessment.caveats).not.toContain(brandWideCaveat('Museum'));
    });
  });
});
