import type { RequirementProfile } from '@accessrelay/contracts';
import type { DraftConfirmationQuestion, StopComparison, StopEvidence } from '../types.js';

export type ItineraryExport = {
  schemaVersion: 'accessrelay-itinerary-export/1';
  exportedAt: string;
  evaluationTime: string;
  warnings: string[];
  requirements: RequirementProfile;
  stops: Array<{
    stopId: string;
    label: string;
    venueId: string;
    revision: number;
    publishedAt: string;
    fetchedAt: string;
    assessments: StopEvidence['assessments'];
    limitations: string[];
  }>;
  draftedQuestions: DraftConfirmationQuestion[];
  revisionChanges: StopComparison[];
};

/** Local export only. Never includes credentials, cookies, or API keys. */
export function buildItineraryExport(input: {
  exportedAt: string;
  evaluationTime: string;
  profile: RequirementProfile;
  evidence: StopEvidence[];
  draftedQuestions: DraftConfirmationQuestion[];
  revisionChanges: StopComparison[];
}): ItineraryExport {
  const warnings = [
    'Travel between venues is not checked.',
    'Demonstration venue data may be unlabeled demo facts.',
    'Drafted confirmation questions were not sent automatically.',
  ];

  // Exports stay local but redact free-text prompts/needs and never include credentials.
  const safeRequirements: RequirementProfile = {
    schemaVersion: input.profile.schemaVersion,
    visit: input.profile.visit,
    requirements: input.profile.requirements.map((item) => {
      if (item.kind === 'unassessed') {
        return { id: item.id, kind: 'unassessed', required: item.required, text: '[redacted]' };
      }
      return item;
    }),
  };

  return {
    schemaVersion: 'accessrelay-itinerary-export/1',
    exportedAt: input.exportedAt,
    evaluationTime: input.evaluationTime,
    warnings,
    requirements: safeRequirements,
    stops: input.evidence.map((stop) => ({
      stopId: stop.stopId,
      label: stop.label,
      venueId: stop.venueId,
      revision: stop.snapshot.revision,
      publishedAt: stop.snapshot.publishedAt,
      fetchedAt: stop.fetchedAt,
      assessments: stop.assessments,
      limitations: [...new Set(stop.assessments.flatMap((item) => item.limitations))],
    })),
    draftedQuestions: input.draftedQuestions,
    revisionChanges: input.revisionChanges,
  };
}

export function downloadJson(filename: string, value: unknown): void {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function downloadTextReport(filename: string, report: ItineraryExport): void {
  const lines: string[] = [
    'AccessRelay itinerary report',
    `Exported at: ${report.exportedAt}`,
    `Evaluation time: ${report.evaluationTime}`,
    '',
    'Warnings:',
    ...report.warnings.map((item) => `- ${item}`),
    '',
    'Requirements:',
    ...report.requirements.requirements.map((item) => `- ${item.id} (${item.kind}, required=${item.required})`),
    '',
  ];

  for (const stop of report.stops) {
    lines.push(`Stop: ${stop.label} (${stop.venueId})`);
    lines.push(`  Revision ${stop.revision} published ${stop.publishedAt}; fetched ${stop.fetchedAt}`);
    for (const assessment of stop.assessments) {
      lines.push(`  Option ${assessment.visitOptionId}: ${assessment.status}`);
      for (const check of assessment.checks) {
        lines.push(
          `    - ${check.requirementId}: ${check.status} (${check.reasonCode}) facts=[${check.factIds.join(', ')}]`,
        );
      }
    }
    lines.push('');
  }

  if (report.draftedQuestions.length) {
    lines.push('Draft confirmation questions (not sent):');
    for (const question of report.draftedQuestions) {
      lines.push(`- [${question.venueId} r${question.revision}] ${question.question}`);
    }
    lines.push('');
  }

  if (report.revisionChanges.length) {
    lines.push('Revision changes:');
    for (const change of report.revisionChanges) {
      lines.push(
        `- ${change.venueId}: r${change.beforeRevision} → r${change.afterRevision}; changed options=${change.changedVisitOptionIds.join(', ') || 'none'}; facts=${change.changedFactIds.join(', ') || 'none'}`,
      );
    }
  }

  const blob = new Blob([`${lines.join('\n')}\n`], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
