export type CheckStatus = 'meets' | 'conflicts' | 'unknown';

export const CHECK_STATUSES = ['meets', 'conflicts', 'unknown'] as const;

export const REASON_CODES = [
  'SUPPORTED',
  'WIDTH_BELOW_REQUIREMENT',
  'STEP_PRESENT',
  'FACILITY_UNAVAILABLE',
  'MISSING_FACT',
  'STALE_FACT',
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

export type Requirement =
  | { id: string; kind: 'step_free'; required: boolean }
  | { id: string; kind: 'min_clear_width_cm'; value: number; required: boolean }
  | { id: string; kind: 'toilet_feature'; feature: ToiletFeature; required: boolean }
  | { id: string; kind: 'unassessed'; text: string; required: boolean };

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
  type ValidationResult,
} from './validate.js';

export {
  accessSnapshotSchema,
  requirementProfileSchema,
  accessFactSchema,
} from './schemas.js';

