import type { AccessSnapshot, Assessment, Requirement, RequirementProfile, StaffReplyLog } from '@accessrelay/contracts';

/** Local-only planner state. Never registered as an agent tool or sent to peers. */
export type PrivatePlannerState = {
  profile: RequirementProfile;
  stops: ItineraryStopPlan[];
  notes?: string;
};

// ── Phase 4: multi-stop planner ───────────────────────────────────────────────

/** One user-defined stop. placeId and officialWebsiteUrl are public identifiers only. */
export type PlannerStop = {
  id: string;
  label: string;
  address?: string;
  placeId?: string;
  officialWebsiteUrl?: string;
  googleMapsUri?: string;
  openingHours?: string[];
  accessibilityOptions?: {
    wheelchairAccessibleParking: boolean | null;
    wheelchairAccessibleEntrance: boolean | null;
    wheelchairAccessibleRestroom: boolean | null;
    wheelchairAccessibleSeating: boolean | null;
  } | null;
  /** True when the Places website is a brand-wide homepage rather than a branch-specific page. */
  websiteIsBrandWide?: boolean;
  /** When true, the user provided a website URL directly instead of using Places search. */
  useOfficialWebsite: boolean;
};

/** Per-stop visit window. Kept local — never sent to research endpoint. */
export type StopVisit = {
  stopId: string;
  date: string;
  startTime: string;
  endTime: string;
  timeZone: string;
};

/** Three-state need level: required evaluation / soft preference / no information. */
export type AccessNeedLevel = 'required' | 'preference' | 'unknown';

/**
 * One user-specified access need.
 * 'lift', 'parking', 'ramp' map to 'unassessed' requirements in the engine
 * since RequirementProfile has no dedicated kinds for them yet.
 */
export type PlannerNeed = {
  id: string;
  kind: 'step_free' | 'min_clear_width_cm' | 'toilet' | 'lift' | 'parking' | 'ramp' | 'unassessed';
  level: AccessNeedLevel;
  value?: number;           // cm for min_clear_width_cm
  feature?: 'present' | 'grab_rails'; // for toilet
  text?: string;            // for unassessed
};

/** Editable email draft for a stop that needs confirmation or has conflicts. */
export type StopEmailDraft = {
  stopId: string;
  to: string;
  subject: string;
  body: string;
  /** Opt-in: include doorway width/requirements. Defaults to false. */
  includeRequirements: boolean;
  /**
   * The last auto-generated body. When `body` differs from it, the visitor edited the text by
   * hand and automatic reconciliation must never overwrite it.
   */
  generatedBody?: string;
};

/**
 * Persisted outing in localStorage.
 * Saved locally in this browser only; never uploaded.
 */
export type SavedOuting = {
  id: string;
  savedAt: string;
  area: string;
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults?: Record<string, unknown>;
  emailDrafts?: StopEmailDraft[];
  /** Staff replies the visitor pasted and logged locally. Never uploaded. */
  staffReplies?: StaffReplyLog[];
};

export type ItineraryStopPlan = {
  stopId: string;
  label: string;
  venueId: string;
  originLabel: string;
};

export type StopEvidence = {
  stopId: string;
  venueId: string;
  label: string;
  snapshot: AccessSnapshot;
  assessments: Assessment[];
  fetchedAt: string;
  etag: string | null;
};

export type StopComparison = {
  stopId: string;
  venueId: string;
  beforeRevision: number;
  afterRevision: number;
  beforeStatuses: Array<{ visitOptionId: string; status: Assessment['status'] }>;
  afterStatuses: Array<{ visitOptionId: string; status: Assessment['status'] }>;
  changedVisitOptionIds: string[];
  changedFactIds: string[];
};

export type DraftConfirmationQuestion = {
  id: string;
  stopId: string;
  venueId: string;
  revision: number;
  visitOptionId: string;
  requirementId: string;
  reasonCode: string;
  factIds: string[];
  question: string;
  status: 'draft';
};

export type RequirementDraft = {
  id: string;
  kind: Requirement['kind'];
  required: boolean;
  value?: number;
  feature?: 'present' | 'grab_rails';
  text?: string;
  /** Structured facility tag for lift / parking / ramp needs. Free-text notes never carry one. */
  facility?: 'lift' | 'parking' | 'ramp';
  enabled: boolean;
};
