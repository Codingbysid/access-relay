/**
 * Per-stop assessments are DERIVED, never stored.
 *
 * Inputs: the visitor's current needs, each stop's current visit window, the stored
 * public evidence record, and the evaluation time. Editing needs or dates after
 * research therefore updates every downstream step immediately.
 */
import { evaluateEvidence, staffReplyToClaims, type EvidenceAssessment } from '@accessrelay/access-engine';
import type { EvidenceClaim, StaffReplyLog, VenueEvidenceRecord, WebsiteFetchStatus } from '@accessrelay/contracts';
import { buildProfileForStop } from './needs-profile.js';
import type { PlannerNeed, PlannerStop, StopVisit } from '../types.js';

/** Public inputs a research run used. Compared with the current plan to detect staleness. */
export type ResearchedFor = {
  visitDate: string | null;
  officialWebsiteUrl: string | null;
  placeId: string | null;
};

export type StoredSuccess = {
  status: 'success';
  record: VenueEvidenceRecord;
  researchedFor?: ResearchedFor;
};

export type StopAssessmentView = {
  assessment: EvidenceAssessment;
  /**
   * The claims `assessment.checks[].claimIndices` point into: the researched record's claims
   * followed by claims derived from staff replies the visitor logged locally.
   */
  claims: EvidenceClaim[];
  /** Whether the official website could be read; not `ok` means every unknown is "not checked". */
  fetchStatus: WebsiteFetchStatus;
  /** Why this evidence should be refreshed before the visitor relies on it. */
  staleReasons: string[];
  needsRefresh: boolean;
};

export function researchedForStop(stop: PlannerStop, visit: StopVisit | undefined): ResearchedFor {
  return {
    visitDate: visit?.date ?? null,
    officialWebsiteUrl: stop.officialWebsiteUrl ?? null,
    placeId: stop.placeId ?? null,
  };
}

export function staleReasonsFor(
  researched: ResearchedFor | undefined,
  current: ResearchedFor,
): string[] {
  if (!researched) return [];
  const reasons: string[] = [];
  if (researched.visitDate !== current.visitDate) {
    reasons.push(
      `The visit date changed (${researched.visitDate ?? 'none'} → ${current.visitDate ?? 'none'}) since this was researched. Time-sensitive facts such as lift status and temporary closures may differ.`,
    );
  }
  if (
    researched.officialWebsiteUrl !== current.officialWebsiteUrl ||
    researched.placeId !== current.placeId
  ) {
    reasons.push('The venue or branch changed since this was researched.');
  }
  return reasons;
}

/** Claims for a stop from replies the visitor logged in this browser (never sent anywhere). */
export function staffReplyClaimsForStop(
  stop: PlannerStop,
  record: VenueEvidenceRecord,
  staffReplies: readonly StaffReplyLog[] | undefined,
): EvidenceClaim[] {
  const venue = {
    venueId: record.venueId ?? record.placeId ?? stop.id,
    branchName: record.displayName || stop.label,
    sourceUrl: stop.officialWebsiteUrl ?? record.websiteUri ?? 'urn:accessrelay:staff-reply-logged-locally',
  };
  return (staffReplies ?? [])
    .filter((reply) => reply.stopId === stop.id)
    .flatMap((reply) => staffReplyToClaims(reply, venue));
}

export function assessStop(input: {
  stop: PlannerStop;
  result: StoredSuccess;
  needs: PlannerNeed[];
  visit: StopVisit | undefined;
  evaluationTime: string;
  staffReplies?: readonly StaffReplyLog[];
}): StopAssessmentView {
  const { stop, result, needs, visit, evaluationTime } = input;
  const staffClaims = staffReplyClaimsForStop(stop, result.record, input.staffReplies);
  const record: VenueEvidenceRecord =
    staffClaims.length > 0 ? { ...result.record, claims: [...result.record.claims, ...staffClaims] } : result.record;
  const staleReasons = staleReasonsFor(result.researchedFor, researchedForStop(stop, visit));
  let assessment: EvidenceAssessment;
  if (visit) {
    assessment = evaluateEvidence(record, buildProfileForStop(needs, visit), evaluationTime);
  } else {
    assessment = {
      venueId: stop.label,
      evaluatedAt: evaluationTime,
      status: 'unknown',
      checks: [],
      caveats: ['No visit window available for evaluation.'],
    };
  }
  if (stop.websiteIsBrandWide) {
    assessment = {
      ...assessment,
      caveats: [...assessment.caveats, brandWideCaveat(stop.label)],
    };
  }
  if (staleReasons.length > 0) {
    assessment = {
      ...assessment,
      caveats: [...assessment.caveats, ...staleReasons.map((reason) => `Refresh needed: ${reason}`)],
    };
  }
  return { assessment, claims: record.claims, fetchStatus: record.fetchStatus ?? 'ok', staleReasons, needsRefresh: staleReasons.length > 0 };
}

/** Caveat kept in the assessment (and exports); Step 4 shows its own listing warning, so it hides this copy. */
export function brandWideCaveat(stopLabel: string): string {
  return `The website for ${stopLabel} is a brand-wide homepage; findings may describe the organisation rather than this branch.`;
}

export function deriveAssessments(input: {
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, { status: string } | undefined>;
  evaluationTime: string;
  staffReplies?: readonly StaffReplyLog[];
}): Record<string, StopAssessmentView> {
  const out: Record<string, StopAssessmentView> = {};
  input.stops.forEach((stop, index) => {
    const result = input.researchResults[stop.id];
    if (!result || result.status !== 'success') return;
    const visit = input.stopVisits.find((v) => v.stopId === stop.id) ?? input.stopVisits[index];
    out[stop.id] = assessStop({
      stop,
      result: result as StoredSuccess,
      needs: input.needs,
      visit,
      evaluationTime: input.evaluationTime,
      ...(input.staffReplies ? { staffReplies: input.staffReplies } : {}),
    });
  });
  return out;
}
