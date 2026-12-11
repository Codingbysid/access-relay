import { useId, useState } from 'react';
import type { CheckStatus, ReasonCode } from '@accessrelay/contracts';
import type { DraftConfirmationQuestion, StopComparison, StopEvidence } from '../types.js';
import { StatusBadge } from './StatusBadge.js';
import { meetingAlternatives, overallStatus } from '../lib/compare.js';

const REASON_LABELS: Record<ReasonCode, string> = {
  SUPPORTED: 'Supported by published facts',
  WIDTH_BELOW_REQUIREMENT: 'Clear width is below your required minimum',
  STEP_PRESENT: 'Step present on this route',
  FACILITY_UNAVAILABLE: 'Facility is currently unavailable',
  MISSING_FACT: 'Missing published fact',
  STALE_FACT: 'Published fact has expired and needs reconfirmation',
  PARTIAL_TEMPORAL_COVERAGE:
    'Published evidence covers only part of your visit window',
  CONFLICTING_FACTS: 'Conflicting facts published for this feature',
  UNSUPPORTED_REQUIREMENT: 'Not automatically assessed',
  PATH_INCOMPLETE: 'Published route inventory is incomplete',
  OUTSIDE_OPENING_INTERVAL: 'Visit window is outside opening hours',
  FUTURE_STATUS_UNCONFIRMED:
    'Future lift status is unconfirmed and needs reconfirmation near your visit',
};

const SHORT_STATUS: Record<CheckStatus, string> = {
  meets: 'MEETS',
  conflicts: 'CONFLICT',
  unknown: 'UNKNOWN',
};

const STATUS_ICON: Record<CheckStatus, string> = {
  meets: '✓',
  conflicts: '✕',
  unknown: '!',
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
  stopNumber: number;
  eyebrow: string;
  originLabel: string;
  evidence: StopEvidence;
  comparison?: StopComparison;
  questions: DraftConfirmationQuestion[];
  /** Decorative atmosphere image for the stop (not a published fact). */
  mediaSrc?: string;
  mediaAlt?: string;
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback.
    }
  }
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export function EvidenceCard({
  stopNumber,
  eyebrow,
  originLabel,
  evidence,
  comparison,
  questions,
  mediaSrc,
  mediaAlt = '',
}: Props) {
  const [open, setOpen] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyAnnouncement, setCopyAnnouncement] = useState<string>('');
  const panelId = useId();
  const status = overallStatus(evidence.assessments);
  const changed = Boolean(
    comparison &&
      (comparison.changedVisitOptionIds.length > 0 ||
        comparison.changedFactIds.length > 0 ||
        comparison.beforeRevision !== comparison.afterRevision),
  );
  const alternatives = meetingAlternatives(evidence.assessments);
  const recommendedId = alternatives[0]?.visitOptionId;

  async function copyQuestion(id: string, text: string) {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
      setCopyAnnouncement('Question copied to clipboard.');
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
        setCopyAnnouncement('');
      }, 2000);
    } else {
      setCopyAnnouncement('Unable to copy automatically; please select and copy the text.');
    }
  }

  return (
    <article className={`evidence-card${changed ? ' evidence-changed' : ''}`}>
      {mediaSrc ? (
        <div className="stop-media" aria-hidden={mediaAlt ? undefined : true}>
          <img className="stop-media__img" src={mediaSrc} alt={mediaAlt} loading="lazy" />
        </div>
      ) : null}
      <header className="evidence-header">
        <button
          type="button"
          className="evidence-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          <div className="stop-title-group">
            <span className="stop-number" aria-hidden="true">
              {stopNumber}
            </span>
            <div>
              <span className="stop-eyebrow">{eyebrow}</span>
              <span className="stop-name">{evidence.label}</span>
              <span className="stop-sub">
                {evidence.venueId} · {originLabel}
              </span>
            </div>
          </div>
          <div className="stop-header-right">
            <span className="rev-pill tabular-nums">Rev {evidence.snapshot.revision}</span>
            <span
              className={`data-mode-pill${
                evidence.snapshot.dataMode === 'demo' ? ' data-mode-pill--demo' : ' data-mode-pill--reviewed'
              }`}
            >
              {evidence.snapshot.dataMode === 'demo' ? 'Demo data' : 'Staff-reviewed'}
            </span>
            <StatusBadge status={status} />
            <span className="chevron" aria-hidden="true">
              {open ? '▲' : '▼'}
            </span>
          </div>
        </button>
      </header>

      {changed && comparison ? (
        <p className="change-callout" role="status">
          Revision {comparison.beforeRevision} → {comparison.afterRevision}. Changed options:{' '}
          {comparison.changedVisitOptionIds.join(', ') || 'none'}. Changed facts:{' '}
          {comparison.changedFactIds.join(', ') || 'none'}.
          {alternatives.length
            ? ` Alternative meeting requirements: ${alternatives
                .map((item) => {
                  const option = evidence.snapshot.visitOptions.find(
                    (entry) => entry.id === item.visitOptionId,
                  );
                  return option?.label ?? item.visitOptionId;
                })
                .join(', ')}.`
            : status === 'conflicts' || status === 'unknown'
              ? ' No meeting alternative in this snapshot.'
              : ''}
        </p>
      ) : null}

      {open ? (
        <div id={panelId} className="evidence-body">
          <p className="meta-line">
            Published {evidence.snapshot.publishedAt} · Evaluated {evidence.fetchedAt} ·{' '}
            {evidence.snapshot.dataMode === 'demo' ? 'Demo data' : 'Staff-reviewed'}
            {evidence.snapshot.facts.some((fact) => fact.basis === 'measured')
              ? ' · Includes measured facts'
              : ''}
          </p>

          {evidence.assessments.map((assessment) => {
            const highlighted = comparison?.changedVisitOptionIds.includes(assessment.visitOptionId);
            const isRecommended = recommendedId === assessment.visitOptionId;
            const option = evidence.snapshot.visitOptions.find(
              (item) => item.id === assessment.visitOptionId,
            );
            return (
              <section
                key={assessment.visitOptionId}
                className={`option-block${isRecommended ? ' option-recommended' : ''}${
                  highlighted ? ' option-changed' : ''
                }`}
              >
                {isRecommended ? (
                  <span className="recommended-tag">✦ Recommended alternative</span>
                ) : null}
                <div className="option-head">
                  <h3>{option?.label ?? assessment.visitOptionId}</h3>
                  <StatusBadge status={assessment.status} />
                </div>

                <ul className="check-list">
                  {assessment.checks.map((check) => (
                    <li
                      key={`${assessment.visitOptionId}-${check.requirementId}`}
                      className="check-row"
                    >
                      <div className="check-row__left">
                        <span
                          className={`check-icon check-icon--${check.status}`}
                          aria-hidden="true"
                        >
                          {STATUS_ICON[check.status]}
                        </span>
                        <div>
                          <div className="check-title">
                            {formatRequirementLabel(check.requirementId)}
                          </div>
                          <div className="check-desc">
                            {REASON_LABELS[check.reasonCode] ?? check.reasonCode}
                          </div>
                          {check.factIds.length ? (
                            <div className="fact-chips">
                              {check.factIds.map((factId) => (
                                <span key={factId} className="fact-chip">
                                  {factId}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <span className={`status-tag status-tag--${check.status}`}>
                        {SHORT_STATUS[check.status]}
                      </span>
                    </li>
                  ))}
                </ul>

                {assessment.limitations.length ? (
                  <ul className="limitations-bar">
                    {assessment.limitations.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            );
          })}

          {questions.map((item) => (
            <div key={item.id} className="question-callout">
              <div>
                <p className="question-callout__eyebrow">Drafted confirmation question</p>
                <p className="question-callout__text">{item.question}</p>
                <p className="question-callout__note">
                  For you to ask · never sent automatically ({item.visitOptionId})
                </p>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void copyQuestion(item.id, item.question)}
              >
                {copiedId === item.id ? 'Copied ✓' : 'Copy question'}
              </button>
            </div>
          ))}
          <span className="sr-only" role="status" aria-live="polite">
            {copyAnnouncement}
          </span>
        </div>
      ) : null}
    </article>
  );
}
