import type { EvidenceAssessment } from '@accessrelay/access-engine';
import type { PlannerNeed, PlannerStop, StopEmailDraft } from '../types.js';
import {
  filterUnacceptedGaps,
  needToWebFallbackKey,
  type WebFallbackDecisionMap,
} from './web-fallback-decisions.js';

type SuccessResult = {
  status: 'success';
  assessment: EvidenceAssessment;
  contactEmail: string | null;
};

/** UK venues use Blue Badge wording; every other venue gets region-neutral parking language. */
export function venueUsesUkParkingWording(stop: PlannerStop): boolean {
  const haystack = `${stop.address ?? ''} ${stop.label}`;
  return /\b(?:UK|U\.K\.|United Kingdom|England|Scotland|Wales|Northern Ireland)\b/i.test(haystack);
}

export function formatNeedForEmail(need: PlannerNeed, includePersonal: boolean, stop?: PlannerStop): string {
  if (need.level === 'unknown') return '';
  switch (need.kind) {
    case 'step_free':
      return 'Step-free access at the entrance and along the route to the areas I plan to visit';
    case 'min_clear_width_cm':
      return includePersonal && need.value
        ? `Minimum clear doorway/corridor width of ${need.value} cm`
        : 'Minimum clear doorway width (please confirm the clear opening)';
    case 'toilet':
      return need.feature === 'grab_rails' ? 'Toilet grab rails' : 'Wheelchair-accessible toilet';
    case 'lift':
      return 'Whether the lift is working on the day of my visit';
    case 'parking':
      return stop && venueUsesUkParkingWording(stop)
        ? 'Wheelchair-accessible (Blue Badge or equivalent) parking'
        : 'Accessible / disabled parking';
    case 'ramp':
      return 'Ramp access as an alternative to steps';
    case 'unassessed':
      return includePersonal ? (need.text?.trim() ?? '') : '';
    default: {
      const _exhaustive: never = need.kind;
      void _exhaustive;
      return '';
    }
  }
}

export function generateEmailBody(
  stop: PlannerStop,
  result: SuccessResult,
  needs: PlannerNeed[],
  includePersonal: boolean,
  webFallbackDecisions?: WebFallbackDecisionMap,
): string {
  const unknownOrConflict = result.assessment.checks.filter((c) => c.status !== 'meets');
  const listed = new Set<string>();
  const bullets: string[] = [];

  const pushNeed = (need: PlannerNeed | undefined) => {
    if (!need) return;
    const desc = formatNeedForEmail(need, includePersonal, stop);
    if (!desc || listed.has(desc)) return;
    listed.add(desc);
    bullets.push(`• ${desc}`);
  };

  const gapItems = unknownOrConflict.map((check) => {
    const need = needs.find((n) => n.id === check.requirementId);
    return {
      check,
      need,
      needKey: need ? (needToWebFallbackKey(need) ?? undefined) : undefined,
    };
  });
  const unacceptedGaps = webFallbackDecisions
    ? filterUnacceptedGaps(gapItems, webFallbackDecisions, stop.id)
    : gapItems;

  if (unacceptedGaps.length > 0) {
    for (const item of unacceptedGaps) {
      pushNeed(item.need);
    }
  }

  if (includePersonal) {
    const personalItems = needs
      .filter((n) => n.level !== 'unknown')
      .map((need) => ({ need, needKey: needToWebFallbackKey(need) ?? undefined }));
    const unacceptedPersonal = webFallbackDecisions
      ? filterUnacceptedGaps(personalItems, webFallbackDecisions, stop.id)
      : personalItems;
    for (const item of unacceptedPersonal) {
      pushNeed(item.need);
    }
  }

  const lines: string[] = [
    `Dear ${stop.label} team,`,
    '',
    'I am planning a visit to your venue and would like to confirm some accessibility information before my arrival.',
    '',
  ];

  if (bullets.length > 0) {
    lines.push(
      'The following accessibility features could not be confirmed from your published information:',
      '',
      ...bullets,
      '',
    );
  }

  lines.push(
    'Could you please confirm whether these are available at your venue?',
    '',
    'Thank you for your assistance.',
    '',
    '---',
    'Note: This enquiry was drafted using AccessRelay. This is a draft only — not sent automatically.',
    'Please verify details before sending.',
  );

  return lines.join('\n');
}

export function generateDraftForStop(
  stop: PlannerStop,
  result: SuccessResult,
  needs: PlannerNeed[],
  webFallbackDecisions?: WebFallbackDecisionMap,
): StopEmailDraft {
  return {
    stopId: stop.id,
    to: result.contactEmail ?? '',
    subject: `Accessibility enquiry – ${stop.label}`,
    body: generateEmailBody(stop, result, needs, false, webFallbackDecisions),
    includeRequirements: false,
  };
}

export type DraftReconciliation = {
  draft: StopEmailDraft;
  /** The visitor edited the text by hand and the suggested text has since changed. */
  outdated: boolean;
  /** The visitor edited the body by hand. */
  edited: boolean;
};

/**
 * Bring a stored draft in line with the latest assessments WITHOUT overwriting manual edits.
 *
 * - No draft yet: adopt the generated one.
 * - Unedited draft: follow the newest generated text.
 * - Hand-edited draft: keep the visitor's text and report `outdated` when the suggestion moved.
 */
export function reconcileDraft(
  existing: StopEmailDraft | undefined,
  generated: StopEmailDraft,
  freshBody: string,
): DraftReconciliation {
  if (!existing) {
    return {
      draft: { ...generated, body: freshBody, generatedBody: freshBody },
      outdated: false,
      edited: false,
    };
  }
  const edited =
    existing.generatedBody !== undefined
      ? existing.body !== existing.generatedBody
      : existing.body !== freshBody;
  if (!edited) {
    return {
      draft: { ...existing, body: freshBody, generatedBody: freshBody },
      outdated: false,
      edited: false,
    };
  }
  return {
    draft: existing,
    edited: true,
    outdated: existing.generatedBody !== undefined && existing.generatedBody !== freshBody,
  };
}

/** Explicit visitor action: replace the draft body (and any hand edits) with the suggestion. */
export function regenerateDraft(existing: StopEmailDraft, freshBody: string): StopEmailDraft {
  return { ...existing, body: freshBody, generatedBody: freshBody };
}
