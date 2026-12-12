import { buildProfile } from './profile.js';
import type { PlannerNeed, RequirementDraft, StopVisit } from '../types.js';

export function needToRequirementDraft(need: PlannerNeed): RequirementDraft | null {
  const enabled = need.level !== 'unknown';
  const required = need.level === 'required';

  switch (need.kind) {
    case 'step_free':
      return { id: need.id, kind: 'step_free', required, enabled };
    case 'min_clear_width_cm': {
      if (!need.value || need.value <= 0) return null;
      return { id: need.id, kind: 'min_clear_width_cm', required, value: need.value, enabled };
    }
    case 'toilet':
      return {
        id: need.id,
        kind: 'toilet_feature',
        required,
        feature: need.feature ?? 'present',
        enabled,
      };
    case 'lift':
      return { id: need.id, kind: 'unassessed', required, text: 'Lift access', facility: 'lift', enabled };
    case 'parking':
      return {
        id: need.id,
        kind: 'unassessed',
        required,
        text: 'Accessible parking',
        facility: 'parking',
        enabled,
      };
    case 'ramp':
      return { id: need.id, kind: 'unassessed', required, text: 'Ramp access', facility: 'ramp', enabled };
    case 'unassessed':
      // Free-text notes carry no facility tag: they are never keyword-matched against evidence.
      return {
        id: need.id,
        kind: 'unassessed',
        required,
        text: need.text?.trim() || 'Unspecified need',
        enabled,
      };
    default: {
      const _exhaustive: never = need.kind;
      void _exhaustive;
      return null;
    }
  }
}

export function buildProfileForStop(needs: PlannerNeed[], stopVisit: StopVisit) {
  const drafts = needs
    .map(needToRequirementDraft)
    .filter((d): d is RequirementDraft => d !== null);
  return buildProfile(drafts, stopVisit);
}

