import type { Assessment } from '@accessrelay/contracts';
import type { DraftConfirmationQuestion, StopEvidence } from '../types.js';

/** Draft-only confirmation questions. Never sent automatically to venues or models. */
export function draftConfirmationQuestions(evidence: StopEvidence[]): DraftConfirmationQuestion[] {
  const drafts: DraftConfirmationQuestion[] = [];
  for (const stop of evidence) {
    for (const assessment of stop.assessments) {
      for (const check of assessment.checks) {
        if (check.status !== 'unknown') continue;
        drafts.push({
          id: `${stop.stopId}:${assessment.visitOptionId}:${check.requirementId}`,
          stopId: stop.stopId,
          venueId: stop.venueId,
          revision: assessment.revision,
          visitOptionId: assessment.visitOptionId,
          requirementId: check.requirementId,
          reasonCode: check.reasonCode,
          factIds: [...check.factIds],
          question: questionFor(check, assessment, stop),
          status: 'draft',
        });
      }
    }
  }
  return drafts;
}

function questionFor(
  check: Assessment['checks'][number],
  assessment: Assessment,
  stop: StopEvidence,
): string {
  const option = stop.snapshot.visitOptions.find((item) => item.id === assessment.visitOptionId);
  const optionLabel = option?.label ?? assessment.visitOptionId;
  switch (check.reasonCode) {
    case 'STALE_FACT':
      return `Can ${stop.label} confirm whether ${check.requirementId} is still current for “${optionLabel}” (revision ${assessment.revision})?`;
    case 'MISSING_FACT':
      return `Does ${stop.label} publish evidence for ${check.requirementId} on “${optionLabel}”?`;
    case 'CONFLICTING_FACTS':
      return `Which published claim should visitors trust for ${check.requirementId} on “${optionLabel}” (facts ${check.factIds.join(', ') || 'none'})?`;
    case 'FUTURE_STATUS_UNCONFIRMED':
      return `Can ${stop.label} reconfirm operational status for “${optionLabel}” near the visit (currently unknown for planning)?`;
    case 'UNSUPPORTED_REQUIREMENT':
      return `AccessRelay cannot assess ${check.requirementId} yet. Ask ${stop.label} staff directly before relying on this need.`;
    case 'PATH_INCOMPLETE':
      return `Is the published path inventory for “${optionLabel}” complete enough to judge ${check.requirementId}?`;
    default:
      return `Please confirm ${check.requirementId} for “${optionLabel}” at ${stop.label} (reason ${check.reasonCode}).`;
  }
}
