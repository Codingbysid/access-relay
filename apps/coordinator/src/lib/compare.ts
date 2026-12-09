import type { AccessSnapshot, Assessment } from '@accessrelay/contracts';
import type { StopComparison, StopEvidence } from '../types.js';

export function compareStopEvidence(before: StopEvidence, after: StopEvidence): StopComparison {
  const beforeStatuses = before.assessments.map((item) => ({
    visitOptionId: item.visitOptionId,
    status: item.status,
  }));
  const afterStatuses = after.assessments.map((item) => ({
    visitOptionId: item.visitOptionId,
    status: item.status,
  }));

  const changedVisitOptionIds = afterStatuses
    .filter((item) => {
      const previous = beforeStatuses.find((entry) => entry.visitOptionId === item.visitOptionId);
      return !previous || previous.status !== item.status;
    })
    .map((item) => item.visitOptionId);

  const changedFactIds = diffFactValues(before.snapshot, after.snapshot);

  return {
    stopId: after.stopId,
    venueId: after.venueId,
    beforeRevision: before.snapshot.revision,
    afterRevision: after.snapshot.revision,
    beforeStatuses,
    afterStatuses,
    changedVisitOptionIds,
    changedFactIds,
  };
}

function diffFactValues(before: AccessSnapshot, after: AccessSnapshot): string[] {
  const previous = new Map(before.facts.map((fact) => [fact.id, fact.value]));
  const changed: string[] = [];
  for (const fact of after.facts) {
    if (!previous.has(fact.id) || previous.get(fact.id) !== fact.value) {
      changed.push(fact.id);
    }
  }
  for (const id of previous.keys()) {
    if (!after.facts.some((fact) => fact.id === id)) changed.push(id);
  }
  return [...new Set(changed)];
}

/** Visit options are alternatives: any meets wins; else unknown; else conflicts. */
export function overallStatus(assessments: Assessment[]): Assessment['status'] {
  if (assessments.length === 0) return 'unknown';
  if (assessments.some((item) => item.status === 'meets')) return 'meets';
  if (assessments.some((item) => item.status === 'unknown')) return 'unknown';
  return 'conflicts';
}

/** Prefer a meeting ground-floor (or other) alternative when one option conflicts. */
export function meetingAlternatives(assessments: Assessment[]): Assessment[] {
  const hasConflict = assessments.some((item) => item.status === 'conflicts');
  if (!hasConflict) return [];
  return assessments.filter((item) => item.status === 'meets');
}
