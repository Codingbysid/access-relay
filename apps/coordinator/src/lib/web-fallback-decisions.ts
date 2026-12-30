import type { PlannerNeed } from '../types.js';

export type WebFallbackDecision = 'ask_venue' | 'accept_skip_email';

/** Map keyed by `${stopId}:${needKey}` */
export type WebFallbackDecisionMap = Record<string, WebFallbackDecision>;

export function makeWebDecisionKey(stopId: string, needKey: string): string {
  return `${stopId}:${needKey}`;
}

export function isWebFindingAccepted(
  decisions: WebFallbackDecisionMap,
  stopId: string,
  needKey: string,
): boolean {
  return decisions[makeWebDecisionKey(stopId, needKey)] === 'accept_skip_email';
}

export function toggleWebFindingDecision(
  decisions: WebFallbackDecisionMap,
  stopId: string,
  needKey: string,
  next: WebFallbackDecision,
): WebFallbackDecisionMap {
  return {
    ...decisions,
    [makeWebDecisionKey(stopId, needKey)]: next,
  };
}

/**
 * Filters out any gap/question whose needKey was explicitly accepted by the user
 * from a Tier-2 web search finding.
 */
export function filterUnacceptedGaps<T extends { needKey?: string }>(
  gaps: T[],
  decisions: WebFallbackDecisionMap,
  stopId: string,
): T[] {
  return gaps.filter((gap) => {
    if (!gap.needKey) return true;
    return !isWebFindingAccepted(decisions, stopId, gap.needKey);
  });
}

/** Maps a PlannerNeed to its Tier-2 web fallback needKey, or null if not mapped. */
export function needToWebFallbackKey(need: PlannerNeed): string | null {
  switch (need.kind) {
    case 'step_free':
      return 'step_free';
    case 'min_clear_width_cm':
      return 'doorway_width';
    case 'toilet':
      return need.feature === 'grab_rails' ? null : 'accessible_toilet';
    case 'lift':
      return 'lift';
    case 'parking':
      return 'parking';
    default:
      return null;
  }
}
