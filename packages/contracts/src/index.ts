import type { WebFallbackResult } from './web-fallback.js';

export type CheckStatus = 'meets' | 'conflicts' | 'unknown';

// ── Evidence types ────────────────────────────────────────────────────────────

export const EVIDENCE_PROPERTIES = [
  'step_free_entrance',
  'clear_width_cm',
  'accessible_toilet',
  'toilet_grab_rails',
  'lift_state',
  'lift_present',
  'accessible_parking',
  'ramp_access',
] as const;

export type EvidenceProperty = (typeof EVIDENCE_PROPERTIES)[number];

export const EVIDENCE_SOURCE_TYPES = [
  'google_places',
  'official_website',
  'agentic_venue',
  'staff_published',
  'staff_reply_logged_by_user',
] as const;

export type EvidenceSourceType = (typeof EVIDENCE_SOURCE_TYPES)[number];

export const EVIDENCE_VERIFICATION_STATES = [
  'unverified',
  'grounded_quote',
  'listing_flag',
  'staff_confirmed',
] as const;

export type VerificationState = (typeof EVIDENCE_VERIFICATION_STATES)[number];

export const EXTRACTION_METHODS = ['gemini_grounded', 'heuristic_fallback'] as const;

export type ExtractionMethod = (typeof EXTRACTION_METHODS)[number];

/**
 * A single evidence claim about an accessibility property at a venue.
 * Multiple conflicting claims MUST be preserved — never silently dropped.
 *
 * Rules:
 * - Google Places listing flags (sourceType=google_places, verificationState=listing_flag)
 *   MUST NOT be used to establish clear_width_cm values, ramp slope, internal
 *   step-free continuity, or live lift status. Those properties remain unknown.
 * - supportingQuote may only be empty for google_places listing flags.
 * - observedOrPublishedAt MUST NOT be copied from retrievedAt; leave null when unknown.
 */
export interface EvidenceClaim {
  /** Internal venue ID or Google Place ID of the venue this claim belongs to. */
  venueId: string;
  /** Branch / location name within the venue (or the venue name itself). */
  branchName: string;
  property: EvidenceProperty;
  value: string | number | boolean | null;
  unit?: string | null;
  state: 'known' | 'unknown';
  sourceUrl: string;
  sourceType: EvidenceSourceType;
  /**
   * Verbatim quote from the source page.
   * May be empty string ONLY for google_places listing flags (verificationState='listing_flag').
   */
  supportingQuote: string;
  /** ISO-8601 instant at which the source was retrieved. */
  retrievedAt: string;
  /**
   * ISO-8601 instant when the information was published or observed at the venue.
   * MUST NOT be a copy of retrievedAt — set to null when this is not known.
   */
  observedOrPublishedAt: string | null;
  appliesFrom?: string | null;
  appliesUntil?: string | null;
  verificationState: VerificationState;
  /** How a website claim was extracted. Keyword fallback claims are not AI output. */
  extractionMethod?: ExtractionMethod;
}

/**
 * Properties a visitor can log from a venue staff reply. Local-only: logged replies never leave the
 * browser and are never sent to research, peer venue actions or any server.
 */
export const STAFF_REPLY_PROPERTIES = [
  'step_free_entrance',
  'clear_width_cm',
  'accessible_toilet',
  'toilet_grab_rails',
  'lift_state',
  'accessible_parking',
  'ramp_access',
] as const satisfies readonly EvidenceProperty[];

export type StaffReplyProperty = (typeof STAFF_REPLY_PROPERTIES)[number];

/**
 * A staff reply the visitor pasted and transcribed in their own browser. Converted into
 * `EvidenceClaim`s with `sourceType: 'staff_reply_logged_by_user'` by the access engine.
 */
export interface StaffReplyLog {
  id: string;
  stopId: string;
  /** Calendar date of the reply, `YYYY-MM-DD`, as entered by the visitor. */
  replyDate: string;
  /** Pasted excerpt of the reply; becomes the `supportingQuote` of every claim. */
  excerpt: string;
  /** ISO-8601 instant at which the visitor logged it (injected by the caller). */
  loggedAt: string;
  /** Confirmed facts: yes/no for boolean properties, centimetres for `clear_width_cm`. */
  facts: Partial<Record<StaffReplyProperty, boolean | number>>;
}

/**
 * Whether the venue's official website could be read automatically.
 * `blocked_by_site`: the site refused automated access (HTTP 401/403/429).
 * `unreachable`: the site could not be loaded (timeout, network error, other HTTP error).
 */
export const WEBSITE_FETCH_STATUSES = ['ok', 'blocked_by_site', 'unreachable'] as const;

export type WebsiteFetchStatus = (typeof WEBSITE_FETCH_STATUSES)[number];

/** A structured collection of evidence claims about one venue. */
export interface VenueEvidenceRecord {
  schemaVersion: '1.0';
  /** Internal AccessRelay venue ID, if available. */
  venueId?: string;
  /** Google Places place_id, if available. */
  placeId?: string;
  displayName: string;
  formattedAddress: string;
  websiteUri?: string;
  googleMapsUri?: string;
  timeZone?: string;
  /**
   * All claims collected from all sources.
   * Conflicting claims are preserved — do not deduplicate by value.
   */
  claims: EvidenceClaim[];
  /** Absent means `ok`. When not `ok`, `claims` holds no website evidence. */
  fetchStatus?: WebsiteFetchStatus;
  /** Optional Tier-2 third-party Google Search grounding fallback results. */
  webFallback?: WebFallbackResult | null;
  attribution?: {
    provider: string;
    htmlAttributions?: string[];
  };
  /** ISO-8601 instant at which this record was assembled. */
  retrievedAt: string;
}

export const CHECK_STATUSES = ['meets', 'conflicts', 'unknown'] as const;

export const REASON_CODES = [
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
] as const;

export type ReasonCode = (typeof REASON_CODES)[number];

export const FACT_PROPERTIES = [
  'clear_width_cm',
  'step_free',
  'lift_state',
  'toilet_present',
  'toilet_grab_rails',
] as const;

export type FactProperty = (typeof FACT_PROPERTIES)[number];

export const TOILET_FEATURES = ['present', 'grab_rails'] as const;

export type ToiletFeature = (typeof TOILET_FEATURES)[number];

export const NODE_KINDS = ['entrance', 'junction', 'gallery', 'dining', 'toilet'] as const;

export type NodeKind = (typeof NODE_KINDS)[number];

export const UNASSESSED_FACILITIES = ['lift', 'parking', 'ramp'] as const;

export type UnassessedFacility = (typeof UNASSESSED_FACILITIES)[number];

export type Requirement =
  | { id: string; kind: 'step_free'; required: boolean }
  | { id: string; kind: 'min_clear_width_cm'; value: number; required: boolean }
  | { id: string; kind: 'toilet_feature'; feature: ToiletFeature; required: boolean }
  | {
      id: string;
      kind: 'unassessed';
      text: string;
      required: boolean;
      /**
       * Optional structured facility tag. Only a tagged requirement is matched against
       * lift/parking/ramp evidence; free-text notes (no tag) are never keyword-matched.
       */
      facility?: UnassessedFacility;
    };

export interface RequirementProfile {
  schemaVersion: '1.0';
  requirements: Requirement[];
  visit: {
    startsAt: string;
    endsAt: string;
    timeZone: string;
  };
}

export interface AccessFact {
  id: string;
  subjectId: string;
  property: FactProperty;
  value: boolean | number | 'operational' | 'unavailable' | 'unknown' | null;
  unit?: 'cm';
  state: 'known' | 'unknown';
  basis: 'operator_reported' | 'measured' | 'demo';
  source: {
    url: string;
    label: string;
    publisherRole: string;
  };
  observedAt: string | null;
  validUntil: string | null;
  appliesFrom?: string;
  appliesUntil?: string;
}

export interface AccessNode {
  id: string;
  kind: NodeKind;
}

export interface AccessSegment {
  id: string;
  from: string;
  to: string;
  factIds: string[];
}

export interface AccessPath {
  id: string;
  from: string;
  to: string;
  segmentIds: string[];
  factIds: string[];
}

export interface VisitOption {
  id: string;
  label: string;
  requiredPathIds: string[];
  opensAt: string;
  closesAt: string;
}

export interface AccessSnapshot {
  schemaVersion: '1.0';
  venueId: string;
  revision: number;
  publishedAt: string;
  dataMode: 'demo' | 'operator_reported';
  timeZone: string;
  facts: AccessFact[];
  nodes: AccessNode[];
  segments: AccessSegment[];
  paths: AccessPath[];
  visitOptions: VisitOption[];
  pathInventoryComplete: boolean;
}

export interface RequirementCheck {
  requirementId: string;
  status: CheckStatus;
  reasonCode: ReasonCode;
  factIds: string[];
  pathId?: string;
}

export interface Assessment {
  venueId: string;
  revision: number;
  visitOptionId: string;
  status: CheckStatus;
  checks: RequirementCheck[];
  evaluatedAt: string;
  limitations: string[];
}

export {
  ContractValidationError,
  MAX_PUBLIC_SNAPSHOT_BYTES,
  validateAccessSnapshot,
  validateRequirementProfile,
  validateVenueEvidenceRecord,
  type ValidationResult,
} from './validate.js';

export {
  accessSnapshotSchema,
  requirementProfileSchema,
  accessFactSchema,
  evidenceClaimSchema,
  venueEvidenceRecordSchema,
} from './schemas.js';


export {
  isBrandWideHomepage,
  quoteSupportsProperty,
  type ClaimRuleContext,
  type ClaimRuleResult,
} from './claim-rules.js';

export {
  computeSourceAgeLabel,
  type SourceTier,
  type WebFallbackFinding,
  type WebFallbackResult,
  type WebFallbackSource,
} from './web-fallback.js';
