import { useId, useState } from 'react';
import type { ReasonCode } from '@accessrelay/contracts';
import type { StopComparison, StopEvidence } from '../types.js';
import { StatusBadge } from './StatusBadge.js';
import { meetingAlternatives, overallStatus } from '../lib/compare.js';

const REASON_LABELS: Record<ReasonCode, string> = {
  SUPPORTED: 'Supported by published facts',
  WIDTH_BELOW_REQUIREMENT: 'Clear width is below your required minimum',
  STEP_PRESENT: 'Step present on this route',
  FACILITY_UNAVAILABLE: 'Facility is currently unavailable',
  MISSING_FACT: 'Missing published fact',
  STALE_FACT: 'Published fact has expired and needs reconfirmation',
  CONFLICTING_FACTS: 'Conflicting facts published for this feature',
  UNSUPPORTED_REQUIREMENT: 'Not automatically assessed',
  PATH_INCOMPLETE: 'Published route inventory is incomplete',
  OUTSIDE_OPENING_INTERVAL: 'Visit window is outside opening hours',
  FUTURE_STATUS_UNCONFIRMED: 'Future lift status is unconfirmed and needs reconfirmation near your visit',
};

function formatRequirementLabel(requirementId: string): string {
  if (requirementId.startsWith('opening:')) return 'Opening hours';
  switch (requirementId) {
    case 'req-step':
      return 'Step-free route';
    case 'req-width':
      return 'Minimum clear width';
    case 'req-toilet':
      return 'Accessible toilet';
    case 'req-grab':
      return 'Toilet grab rails';
    case 'req-unassessed':
      return 'Unassessed need';
    default:
      return requirementId;
  }
}

type Props = {
  evidence: StopEvidence;
  comparison?: StopComparison;
};

export function EvidenceCard({ evidence, comparison }: Props) {
  const [open, setOpen] = useState(true);
  const panelId = useId();
  const status = overallStatus(evidence.assessments);
  const changed = Boolean(
    comparison &&
      (comparison.changedVisitOptionIds.length > 0 ||
        comparison.changedFactIds.length > 0 ||
        comparison.beforeRevision !== comparison.afterRevision),
  );
  const alternatives = meetingAlternatives(evidence.assessments);

  return (
    <article className={`evidence-card${changed ? ' evidence-changed' : ''}`}>
      <header className="evidence-header">
        <button
          type="button"
          className="evidence-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          <span>
            {evidence.label}
            <span className="muted"> · {evidence.venueId}</span>
          </span>
          <StatusBadge status={status} />
        </button>
      </header>

      {changed && comparison ? (
        <p className="change-callout" role="status">
          Before/after: revision {comparison.beforeRevision} → {comparison.afterRevision}. Changed
          options: {comparison.changedVisitOptionIds.join(', ') || 'none'}. Changed facts:{' '}
          {comparison.changedFactIds.join(', ') || 'none'}.
          {alternatives.length
            ? ` Ground-floor or other meeting alternative available: ${alternatives
                .map((item) => {
                  const option = evidence.snapshot.visitOptions.find(
                    (entry) => entry.id === item.visitOptionId,
                  );
                  return option?.label ?? item.visitOptionId;
                })
                .join(', ')}.`
            : status === 'conflicts' || status === 'unknown'
              ? ' No meeting alternative in this snapshot; plan is incomplete or conflicting.'
              : ''}
        </p>
      ) : null}

      {open ? (
        <div id={panelId} className="evidence-body">
          <p className="meta">
            Snapshot revision <strong>{evidence.snapshot.revision}</strong> published{' '}
            {evidence.snapshot.publishedAt}. Evaluated {evidence.fetchedAt}.
          </p>
          {evidence.assessments.map((assessment) => {
            const highlighted = comparison?.changedVisitOptionIds.includes(assessment.visitOptionId);
            const option = evidence.snapshot.visitOptions.find(
              (item) => item.id === assessment.visitOptionId,
            );
            return (
              <section
                key={assessment.visitOptionId}
                className={`option-block${highlighted ? ' option-changed' : ''}`}
              >
                <h3>
                  {option?.label ?? assessment.visitOptionId}{' '}
                  <StatusBadge status={assessment.status} />
                </h3>
                <ul>
                  {assessment.checks.map((check) => (
                    <li key={`${assessment.visitOptionId}-${check.requirementId}`}>
                      <StatusBadge status={check.status} />{' '}
                      <strong>{formatRequirementLabel(check.requirementId)}</strong>:{' '}
                      {REASON_LABELS[check.reasonCode] ?? check.reasonCode}
                      {check.factIds.length ? ` (facts: ${check.factIds.join(', ')})` : ''}
                    </li>
                  ))}
                </ul>
                {assessment.limitations.length ? (
                  <ul className="limitations">
                    {assessment.limitations.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : null}
    </article>
  );
}
