import type { AccessSnapshot, Assessment, Requirement, RequirementProfile } from '@accessrelay/contracts';

/** Local-only planner state. Never registered as an agent tool or sent to peers. */
export type PrivatePlannerState = {
  profile: RequirementProfile;
  stops: ItineraryStopPlan[];
  notes?: string;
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
  enabled: boolean;
};
