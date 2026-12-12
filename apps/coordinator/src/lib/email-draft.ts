import type { EvidenceAssessment } from '@accessrelay/access-engine';
import type { PlannerNeed, PlannerStop, StopEmailDraft } from '../types.js';

type SuccessResult = {
  status: 'success';
  assessment: EvidenceAssessment;
  contactEmail: string | null;
};

export function formatNeedForEmail(need: PlannerNeed, includePersonal: boolean): string {
  if (need.level === 'unknown') return '';
  switch (need.kind) {
    case 'step_free':
      return 'Step-free access throughout (no steps or stairs on the route)';
    case 'min_clear_width_cm':
      return includePersonal && need.value
        ? `Minimum clear doorway/corridor width of ${need.value} cm`
        : 'Minimum clear doorway width (please confirm the clear opening)';
    case 'toilet':
      return need.feature === 'grab_rails' ? 'Toilet grab rails' : 'Accessible toilet';
    case 'lift':
      return 'Lift access to reach upper floors';
    case 'parking':
      return 'Accessible parking (Blue Badge or equivalent)';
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
): string {
  const unknownOrConflict = result.assessment.checks.filter((c) => c.status !== 'meets');
  const listed = new Set<string>();
  const bullets: string[] = [];

  const pushNeed = (need: PlannerNeed | undefined) => {
    if (!need) return;
    const desc = formatNeedForEmail(need, includePersonal);
    if (!desc || listed.has(desc)) return;
    listed.add(desc);
    bullets.push(`• ${desc}`);
  };

  if (unknownOrConflict.length > 0) {
    for (const check of unknownOrConflict) {
      pushNeed(needs.find((n) => n.id === check.requirementId));
    }
  }

  if (includePersonal) {
    for (const need of needs.filter((n) => n.level !== 'unknown')) {
      pushNeed(need);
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
): StopEmailDraft {
  return {
    stopId: stop.id,
    to: result.contactEmail ?? '',
    subject: `Accessibility enquiry – ${stop.label}`,
    body: generateEmailBody(stop, result, needs, false),
    includeRequirements: false,
  };
}
