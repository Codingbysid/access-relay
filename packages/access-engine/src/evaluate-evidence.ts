/**
 * evaluate-evidence.ts
 *
 * Converts a VenueEvidenceRecord + RequirementProfile into an EvidenceAssessment
 * using honest three-state semantics. This module does NOT fabricate AccessSnapshot
 * node/segment graphs from website statements.
 *
 * Key rules:
 * - listing_flag true (google_places) + step_free req → unknown (needs confirmation)
 *   unless there is also a grounded_quote / staff_confirmed claim.
 * - listing_flag false (google_places) with no grounded override → conflicts (listing warning).
 * - Conflicting known grounded claims → unknown CONFLICTING_FACTS.
 * - grounded clear_width_cm below requirement → conflicts.
 * - Missing relevant claims → unknown.
 * - Preserves all claims; never silently drops conflicting evidence.
 */

import { quoteSupportsProperty } from '@accessrelay/contracts';
import type {
  CheckStatus,
  EvidenceClaim,
  EvidenceProperty,
  RequirementProfile,
  VenueEvidenceRecord,
  VerificationState,
} from '@accessrelay/contracts';

// ── Public types ─────────────────────────────────────────────────────────────

export const EVIDENCE_REASON_CODES = [
  'SUPPORTED',
  'LISTING_FLAG_ONLY',
  'LISTING_REPORTS_UNAVAILABLE',
  'MISSING_EVIDENCE',
  'CONFLICTING_FACTS',
  'WIDTH_BELOW_REQUIREMENT',
  'STEP_PRESENT',
  'FACILITY_UNAVAILABLE',
  'UNSUPPORTED_REQUIREMENT',
  'CLAIM_NOT_SPECIFIC',
  /** A lift is reported on the official website, but live visit-day operation is not published. */
  'LIFT_PRESENT_UNCONFIRMED',
] as const;

export type EvidenceReasonCode = (typeof EVIDENCE_REASON_CODES)[number];

export interface EvidenceCheck {
  /** The requirement id from the RequirementProfile. */
  requirementId: string;
  status: CheckStatus;
  reasonCode: EvidenceReasonCode;
  /**
   * Zero-based indices into VenueEvidenceRecord.claims for the claims
   * that informed this check.
   */
  claimIndices: number[];
}

export interface EvidenceAssessment {
  venueId: string;
  evaluatedAt: string;
  status: CheckStatus;
  checks: EvidenceCheck[];
  /**
   * Plain-language notes about limitations or caveats that apply to this
   * assessment.  Always at least one entry when status is not 'meets'.
   */
  caveats: string[];
}

// ── Internal helpers ─────────────────────────────────────────────────────────

type GroundedVerificationState = 'grounded_quote' | 'staff_confirmed';

function isGrounded(state: VerificationState): state is GroundedVerificationState {
  return state === 'grounded_quote' || state === 'staff_confirmed';
}

interface IndexedClaim {
  index: number;
  claim: EvidenceClaim;
}

function claimsForProperty(record: VenueEvidenceRecord, property: EvidenceProperty): IndexedClaim[] {
  return record.claims
    .map((claim, index) => ({ index, claim }))
    .filter(({ claim }) => claim.property === property && claim.state === 'known');
}

/** Properties whose affirmative website quotes must explicitly say the thing (see claim-rules). */
const STRICT_AFFIRMATIVE_PROPERTIES: ReadonlySet<EvidenceProperty> = new Set<EvidenceProperty>([
  'step_free_entrance',
  'accessible_toilet',
  'toilet_grab_rails',
  'accessible_parking',
  'ramp_access',
  'lift_state',
]);

/**
 * A grounded affirmative claim from a public website only counts when its quote explicitly
 * supports the property. Staff-confirmed claims, listing flags and structured peer claims are
 * not re-judged here.
 */
function qualifiesAsAffirmative(claim: EvidenceClaim): boolean {
  if (!STRICT_AFFIRMATIVE_PROPERTIES.has(claim.property)) return true;
  if (!isAffirmativeValue(claim.value)) return true;
  if (claim.verificationState !== 'grounded_quote' || claim.sourceType !== 'official_website') return true;
  return quoteSupportsProperty(claim.property, claim.supportingQuote, {
    observedOrPublishedAt: claim.observedOrPublishedAt,
    appliesFrom: claim.appliesFrom ?? null,
  }).ok;
}

/** Separate grounded claims from listing-flag claims. */
function partitionClaims(indexed: IndexedClaim[]): {
  grounded: IndexedClaim[];
  listingFlags: IndexedClaim[];
} {
  const grounded = indexed.filter(({ claim }) => isGrounded(claim.verificationState));
  const listingFlags = indexed.filter(({ claim }) => claim.verificationState === 'listing_flag');
  return { grounded, listingFlags };
}

function isAffirmativeValue(value: EvidenceClaim['value']): boolean {
  return value === true || value === 'operational' || value === 'present';
}

function isNegativeValue(value: EvidenceClaim['value']): boolean {
  return value === false || value === 'unavailable';
}

/** Build an EvidenceCheck for a boolean or presence property (step_free, accessible_toilet, toilet_grab_rails). */
export function evaluateBooleanProperty(
  requirementId: string,
  property: EvidenceProperty,
  conflictReasonCode: 'STEP_PRESENT' | 'FACILITY_UNAVAILABLE',
  record: VenueEvidenceRecord,
): EvidenceCheck {
  const known = claimsForProperty(record, property);
  const partitioned = partitionClaims(known);
  const unspecific = partitioned.grounded.filter(({ claim }) => !qualifiesAsAffirmative(claim));
  const grounded = partitioned.grounded.filter(({ claim }) => qualifiesAsAffirmative(claim));
  const { listingFlags } = partitioned;

  if (grounded.length === 0 && listingFlags.length === 0) {
    if (unspecific.length > 0) {
      return {
        requirementId,
        status: 'unknown',
        reasonCode: 'CLAIM_NOT_SPECIFIC',
        claimIndices: unspecific.map(({ index }) => index),
      };
    }
    return {
      requirementId,
      status: 'unknown',
      reasonCode: 'MISSING_EVIDENCE',
      claimIndices: [],
    };
  }

  if (grounded.length > 0) {
    const trueGrounded = grounded.filter(({ claim }) => isAffirmativeValue(claim.value));
    const falseGrounded = grounded.filter(({ claim }) => isNegativeValue(claim.value));

    if (trueGrounded.length > 0 && falseGrounded.length > 0) {
      return {
        requirementId,
        status: 'unknown',
        reasonCode: 'CONFLICTING_FACTS',
        claimIndices: grounded.map(({ index }) => index),
      };
    }

    if (falseGrounded.length > 0) {
      return {
        requirementId,
        status: 'conflicts',
        reasonCode: conflictReasonCode,
        claimIndices: falseGrounded.map(({ index }) => index),
      };
    }

    if (trueGrounded.length > 0) {
      const negativeListing = listingFlags.filter(({ claim }) => isNegativeValue(claim.value));
      if (negativeListing.length > 0) {
        return {
          requirementId,
          status: 'unknown',
          reasonCode: 'CONFLICTING_FACTS',
          claimIndices: [...trueGrounded, ...negativeListing].map(({ index }) => index),
        };
      }
      return {
        requirementId,
        status: 'meets',
        reasonCode: 'SUPPORTED',
        claimIndices: trueGrounded.map(({ index }) => index),
      };
    }
  }

  const negativeListing = listingFlags.filter(({ claim }) => isNegativeValue(claim.value));
  if (negativeListing.length > 0) {
    return {
      requirementId,
      status: 'conflicts',
      reasonCode: 'LISTING_REPORTS_UNAVAILABLE',
      claimIndices: negativeListing.map(({ index }) => index),
    };
  }

  if (listingFlags.length > 0 && listingFlags.some(({ claim }) => isAffirmativeValue(claim.value))) {
    return {
      requirementId,
      status: 'unknown',
      reasonCode: 'LISTING_FLAG_ONLY',
      claimIndices: listingFlags.map(({ index }) => index),
    };
  }

  return {
    requirementId,
    status: 'unknown',
    reasonCode: 'MISSING_EVIDENCE',
    claimIndices: known.map(({ index }) => index),
  };
}

/**
 * A lift need is about live visit-day operation (`lift_state`). When the official website only says
 * a lift exists (`lift_present`), the answer is still unknown, but it is NOT "no published
 * information": the check points at the lift claim so the visitor sees what was reported.
 */
function evaluateLiftNeed(requirementId: string, record: VenueEvidenceRecord): EvidenceCheck {
  const check = evaluateBooleanProperty(requirementId, 'lift_state', 'FACILITY_UNAVAILABLE', record);
  if (check.status !== 'unknown' || check.reasonCode !== 'MISSING_EVIDENCE') return check;
  const presence = claimsForProperty(record, 'lift_present').filter(
    ({ claim }) => claim.value === true && isGrounded(claim.verificationState),
  );
  if (presence.length === 0) return check;
  return {
    requirementId,
    status: 'unknown',
    reasonCode: 'LIFT_PRESENT_UNCONFIRMED',
    claimIndices: presence.map(({ index }) => index),
  };
}

/** Build an EvidenceCheck for clear_width_cm requirement. */
function evaluateWidthProperty(
  requirementId: string,
  minimumCm: number,
  record: VenueEvidenceRecord,
): EvidenceCheck {
  const known = claimsForProperty(record, 'clear_width_cm');
  const { grounded, listingFlags } = partitionClaims(known);

  if (grounded.length === 0 && listingFlags.length === 0) {
    return {
      requirementId,
      status: 'unknown',
      reasonCode: 'MISSING_EVIDENCE',
      claimIndices: [],
    };
  }

  if (grounded.length === 0) {
    // Listing flags must NOT establish doorway width
    return {
      requirementId,
      status: 'unknown',
      reasonCode: 'LISTING_FLAG_ONLY',
      claimIndices: listingFlags.map(({ index }) => index),
    };
  }

  // Filter to numeric values only
  const numericGrounded = grounded.filter(({ claim }) => typeof claim.value === 'number');

  if (numericGrounded.length === 0) {
    return {
      requirementId,
      status: 'unknown',
      reasonCode: 'MISSING_EVIDENCE',
      claimIndices: grounded.map(({ index }) => index),
    };
  }

  // Check for conflicting numeric values (allow a small tolerance for rounding)
  const values = numericGrounded.map(({ claim }) => claim.value as number);
  const distinct = [...new Set(values)];
  if (distinct.length > 1) {
    return {
      requirementId,
      status: 'unknown',
      reasonCode: 'CONFLICTING_FACTS',
      claimIndices: numericGrounded.map(({ index }) => index),
    };
  }

  const measuredWidth = distinct[0]!;
  if (measuredWidth < minimumCm) {
    return {
      requirementId,
      status: 'conflicts',
      reasonCode: 'WIDTH_BELOW_REQUIREMENT',
      claimIndices: numericGrounded.map(({ index }) => index),
    };
  }

  return {
    requirementId,
    status: 'meets',
    reasonCode: 'SUPPORTED',
    claimIndices: numericGrounded.map(({ index }) => index),
  };
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Evaluate a VenueEvidenceRecord against a RequirementProfile.
 *
 * Returns an EvidenceAssessment with Meets / Conflicts / Unknown semantics.
 * Does NOT invent AccessSnapshot route graphs. Relies solely on the structured
 * claims present in the record.
 *
 * @param record          Structured evidence collected from public/staff sources.
 * @param profile         Accessibility requirements to evaluate against.
 * @param evaluationTime  ISO-8601 instant supplied by the caller (never reads the clock).
 */
export function evaluateEvidence(
  record: VenueEvidenceRecord,
  profile: RequirementProfile,
  evaluationTime: string,
): EvidenceAssessment {
  const venueId = record.venueId ?? record.placeId ?? record.displayName;
  const caveats: string[] = [];
  const checks: EvidenceCheck[] = [];

  for (const requirement of profile.requirements) {
    let check: EvidenceCheck;

    switch (requirement.kind) {
      case 'step_free': {
        check = evaluateBooleanProperty(requirement.id, 'step_free_entrance', 'STEP_PRESENT', record);
        break;
      }
      case 'min_clear_width_cm': {
        check = evaluateWidthProperty(requirement.id, requirement.value, record);
        break;
      }
      case 'toilet_feature': {
        const property: EvidenceProperty =
          requirement.feature === 'grab_rails' ? 'toilet_grab_rails' : 'accessible_toilet';
        check = evaluateBooleanProperty(requirement.id, property, 'FACILITY_UNAVAILABLE', record);
        break;
      }
      case 'unassessed': {
        // Only an explicitly tagged facility is assessed. Free-text notes are never
        // keyword-matched against lift / parking / ramp evidence.
        if (requirement.facility === 'lift') {
          check = evaluateLiftNeed(requirement.id, record);
        } else if (requirement.facility === 'parking') {
          check = evaluateBooleanProperty(
            requirement.id,
            'accessible_parking',
            'FACILITY_UNAVAILABLE',
            record,
          );
        } else if (requirement.facility === 'ramp') {
          check = evaluateBooleanProperty(requirement.id, 'ramp_access', 'FACILITY_UNAVAILABLE', record);
        } else {
          check = {
            requirementId: requirement.id,
            status: 'unknown',
            reasonCode: 'UNSUPPORTED_REQUIREMENT',
            claimIndices: [],
          };
        }
        break;
      }
      default: {
        // exhaustive guard
        const _exhaustive: never = requirement;
        void _exhaustive;
        check = {
          requirementId: (requirement as { id: string }).id,
          status: 'unknown',
          reasonCode: 'UNSUPPORTED_REQUIREMENT',
          claimIndices: [],
        };
      }
    }

    checks.push(check);
  }

  // Build caveats based on check outcomes
  const hasListingFlagOnly = checks.some((c) => c.reasonCode === 'LISTING_FLAG_ONLY');
  const hasMissing = checks.some((c) => c.reasonCode === 'MISSING_EVIDENCE');
  const hasConflicting = checks.some((c) => c.reasonCode === 'CONFLICTING_FACTS');

  const hasListingUnavailable = checks.some((c) => c.reasonCode === 'LISTING_REPORTS_UNAVAILABLE');
  if (hasListingFlagOnly) {
    caveats.push(
      'Accessibility listing flags alone do not confirm step-free continuity, exact doorway dimensions, or live lift status. On-site or staff verification is recommended.',
    );
  }
  if (hasListingUnavailable) {
    caveats.push(
      'Google Places listing reports this venue is not wheelchair accessible — verify before visiting.',
    );
  }
  if (checks.some((c) => c.reasonCode === 'CLAIM_NOT_SPECIFIC')) {
    caveats.push(
      'The venue\'s wording was too general to confirm one or more needs (for example galleries rather than the entrance, or access for children with additional needs rather than wheelchair users). Ask the venue directly.',
    );
  }
  const liftStillUnknown = profile.requirements.some(
    (r) =>
      r.kind === 'unassessed' &&
      r.facility === 'lift' &&
      checks.some((c) => c.requirementId === r.id && c.status === 'unknown'),
  );
  if (
    liftStillUnknown &&
    record.claims.some((c) => c.property === 'lift_present' && c.state === 'known' && c.value === true)
  ) {
    caveats.push(
      'The venue mentions a lift, but whether it is operating on your visit day is not published. Confirm before you travel.',
    );
  }
  if (hasMissing) {
    caveats.push('Some accessibility properties have no published evidence; on-site verification required.');
  }
  if (hasConflicting) {
    caveats.push(
      'Conflicting evidence was found for one or more properties. The assessment cannot determine conformance without additional verification.',
    );
  }

  // Apply three-state aggregation over required checks only
  const requiredChecks = profile.requirements.some((r) => r.required)
    ? checks.filter((c) => {
        const req = profile.requirements.find((r) => r.id === c.requirementId);
        return req?.required ?? true;
      })
    : checks;

  const overallStatus = aggregateChecks(requiredChecks);

  return {
    venueId,
    evaluatedAt: evaluationTime,
    status: overallStatus,
    checks,
    caveats,
  };
}

function aggregateChecks(checks: EvidenceCheck[]): CheckStatus {
  if (checks.some((c) => c.status === 'conflicts')) return 'conflicts';
  if (checks.some((c) => c.status === 'unknown')) return 'unknown';
  if (checks.length === 0) return 'unknown';
  return 'meets';
}
