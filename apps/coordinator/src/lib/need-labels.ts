import type { EvidenceCheck } from '@accessrelay/access-engine';
import type { EvidenceProperty, EvidenceSourceType } from '@accessrelay/contracts';
import type { PlannerNeed } from '../types.js';

/** Plain-language labels shared by the planner UI and the exports. */
export function needLabel(need: PlannerNeed): string {
  switch (need.kind) {
    case 'step_free':
      return 'Step-free access';
    case 'min_clear_width_cm':
      return need.value ? `Doorway ${need.value} cm` : 'Doorway width';
    case 'toilet':
      return need.feature === 'grab_rails' ? 'Toilet grab rails' : 'Accessible toilet';
    case 'lift':
      return 'Lift access';
    case 'parking':
      return 'Accessible parking';
    case 'ramp':
      return 'Ramp access';
    case 'unassessed':
      return 'Other access needs (noted, not assessed)';
    default:
      return 'Need';
  }
}

export function reasonPlainEnglish(check: EvidenceCheck | undefined, need: PlannerNeed): string {
  if (!check) return 'Not assessed.';
  switch (check.reasonCode) {
    case 'SUPPORTED':
      return 'Published information supports this requirement.';
    case 'LISTING_FLAG_ONLY':
      return 'Google Places listing is a broad flag only — not a measured confirmation.';
    case 'LISTING_REPORTS_UNAVAILABLE':
      return 'Google Places listing reports this is not wheelchair accessible — verify before visiting.';
    case 'MISSING_EVIDENCE':
      return 'Researched — no published information found for this requirement.';
    case 'CLAIM_NOT_SPECIFIC':
      return 'The venue\'s wording is too general to confirm this (for example galleries rather than the entrance, or access for children rather than wheelchair users). Ask the venue.';
    case 'CONFLICTING_FACTS':
      return 'Published sources disagree; confirmation is needed.';
    case 'WIDTH_BELOW_REQUIREMENT':
      return `Published clear width is below the ${need.value ?? ''} cm you asked for.`;
    case 'STEP_PRESENT':
      return 'Published information indicates a step or that the entrance is not step-free.';
    case 'FACILITY_UNAVAILABLE':
      return 'Published information indicates this facility is not available.';
    case 'UNSUPPORTED_REQUIREMENT':
      return 'This note is kept for your checklist and is not automatically assessed.';
    default:
      return 'Needs confirmation.';
  }
}

const PROPERTY_LABELS: Record<EvidenceProperty, string> = {
  step_free_entrance: 'Step-free entrance',
  clear_width_cm: 'Clear doorway width',
  accessible_toilet: 'Accessible toilet',
  toilet_grab_rails: 'Toilet grab rails',
  lift_state: 'Lift working status',
  lift_present: 'Lift present',
  accessible_parking: 'Accessible parking',
  ramp_access: 'Ramp access',
};

export function propertyLabel(property: EvidenceProperty): string {
  return PROPERTY_LABELS[property] ?? property;
}

export function sourceLabel(sourceType: EvidenceSourceType): string {
  switch (sourceType) {
    case 'google_places':
      return 'Google Places listing';
    case 'official_website':
      return 'Official website';
    case 'agentic_venue':
      return 'Venue agent';
    case 'staff_published':
      return 'Staff-published';
    default:
      return sourceType;
  }
}

export function statusLabel(status: 'meets' | 'conflicts' | 'unknown'): string {
  return status === 'meets' ? 'Meets requirements' : status === 'conflicts' ? 'Conflicts' : 'Needs confirmation';
}
