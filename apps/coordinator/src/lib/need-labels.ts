import type { EvidenceCheck } from '@accessrelay/access-engine';
import type { EvidenceClaim, EvidenceProperty, EvidenceSourceType, WebsiteFetchStatus } from '@accessrelay/contracts';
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

/** Exact wording shown when a lift is reported on the website but live operation is unconfirmed. */
export const LIFT_PRESENT_UNCONFIRMED_TEXT =
  'Lift reported on official website (quoted below) — live visit-day operation still needs confirmation.';

/** Badge text for a claim logged by the visitor from a staff email reply. */
export const STAFF_REPLY_BADGE = 'Staff reply (logged locally)';

export const STAFF_REPLY_DISCLAIMER =
  'AccessRelay does not send or monitor emails; replies you paste stay in your browser.';

function drivenByStaffReply(check: EvidenceCheck, claims: readonly EvidenceClaim[] | undefined): boolean {
  if (!claims || check.claimIndices.length === 0) return false;
  return check.claimIndices.every((i) => claims[i]?.sourceType === 'staff_reply_logged_by_user');
}

export function reasonPlainEnglish(
  check: EvidenceCheck | undefined,
  need: PlannerNeed,
  claims?: readonly EvidenceClaim[],
  fetchStatus?: WebsiteFetchStatus,
): string {
  if (!check) return 'Not assessed.';
  if (check.reasonCode === 'MISSING_EVIDENCE' && fetchStatus && fetchStatus !== 'ok') {
    return 'Not checked — the venue website could not be read automatically. Confirm this with the venue.';
  }
  if (drivenByStaffReply(check, claims)) {
    switch (check.reasonCode) {
      case 'SUPPORTED':
        return 'A staff reply you logged supports this requirement (AccessRelay did not receive or verify the email).';
      case 'WIDTH_BELOW_REQUIREMENT':
        return `A staff reply you logged gives a clear width below the ${need.value ?? ''} cm you asked for.`;
      case 'STEP_PRESENT':
      case 'FACILITY_UNAVAILABLE':
        return 'A staff reply you logged says this is not available.';
      default:
        break;
    }
  }
  switch (check.reasonCode) {
    case 'LIFT_PRESENT_UNCONFIRMED':
      return LIFT_PRESENT_UNCONFIRMED_TEXT;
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
    case 'staff_reply_logged_by_user':
      return STAFF_REPLY_BADGE;
    default:
      return sourceType;
  }
}

export function statusLabel(status: 'meets' | 'conflicts' | 'unknown'): string {
  return status === 'meets' ? 'Meets requirements' : status === 'conflicts' ? 'Conflicts' : 'Needs confirmation';
}
