import { useState } from 'react';
import type { PlannerNeed, PlannerStop, StopEmailDraft } from '../../types.js';
import type { StopResult } from './Step4ConsentResearch.js';
import { StatusBadge } from '../StatusBadge.js';

type Props = {
  stops: PlannerStop[];
  needs: PlannerNeed[];
  researchResults: Record<string, StopResult>;
  emailDrafts: StopEmailDraft[];
  onEmailDraftsChange: (drafts: StopEmailDraft[]) => void;
  onNext: () => void;
  onBack: () => void;
};

type CopyState = 'idle' | 'copied';

function formatNeedForEmail(need: PlannerNeed, includeMeasurements: boolean): string {
  if (need.level === 'unknown') return '';
  switch (need.kind) {
    case 'step_free':
      return 'Step-free access throughout (no steps or stairs on the route)';
    case 'min_clear_width_cm':
      return includeMeasurements && need.value
        ? `Minimum clear doorway/corridor width of ${need.value} cm`
        : 'Minimum clear doorway width (please confirm the clear opening)';
    case 'toilet':
      return need.feature === 'grab_rails'
        ? 'Accessible toilet with grab rails'
        : 'Accessible toilet';
    case 'lift':
      return 'Lift access to reach upper floors';
    case 'parking':
      return 'Accessible parking (Blue Badge or equivalent)';
    case 'ramp':
      return 'Ramp access as an alternative to steps';
    case 'unassessed':
      return need.text?.trim() ?? '';
    default: {
      const _exhaustive: never = need.kind;
      void _exhaustive;
      return '';
    }
  }
}

function generateEmailBody(
  stop: PlannerStop,
  result: Extract<StopResult, { status: 'success' }>,
  needs: PlannerNeed[],
  includeRequirements: boolean,
): string {
  const unknownOrConflict = result.assessment.checks.filter((c) => c.status !== 'meets');
  const activeNeeds = needs.filter((n) => n.level !== 'unknown');

  const lines: string[] = [
    `Dear ${stop.label} team,`,
    '',
    'I am planning a visit to your venue and would like to confirm some accessibility information before my arrival.',
    '',
  ];

  if (unknownOrConflict.length > 0) {
    lines.push(
      'The following accessibility features could not be confirmed from your published information:',
      '',
    );
    for (const check of unknownOrConflict) {
      const need = needs.find((n) => n.id === check.requirementId);
      if (need) {
        const desc = formatNeedForEmail(need, includeRequirements);
        if (desc) lines.push(`• ${desc}`);
      }
    }
    lines.push('');
  }

  if (includeRequirements && activeNeeds.length > 0) {
    lines.push('For context, the access features I require are:', '');
    for (const need of activeNeeds) {
      const desc = formatNeedForEmail(need, true);
      if (desc) lines.push(`• ${desc}`);
    }
    lines.push('');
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

export function Step5EmailDraft({
  stops,
  needs,
  researchResults,
  emailDrafts,
  onEmailDraftsChange,
  onNext,
  onBack,
}: Props) {
  const [copyStates, setCopyStates] = useState<Record<string, CopyState>>({});

  const needsEmailStops = stops.filter((stop) => {
    const result = researchResults[stop.id];
    if (!result || result.status !== 'success') return false;
    return result.assessment.status !== 'meets';
  });

  function getDraft(stopId: string): StopEmailDraft {
    return emailDrafts.find((d) => d.stopId === stopId) ?? generateDraftForStop(stopId);
  }

  function generateDraftForStop(stopId: string): StopEmailDraft {
    const stop = stops.find((s) => s.id === stopId);
    const result = researchResults[stopId];
    if (!stop || !result || result.status !== 'success') {
      return { stopId, to: '', subject: '', body: '', includeRequirements: false };
    }
    return {
      stopId,
      to: result.contactEmail ?? '',
      subject: `Accessibility enquiry – ${stop.label}`,
      body: generateEmailBody(stop, result, needs, false),
      includeRequirements: false,
    };
  }

  function updateDraft(stopId: string, patch: Partial<StopEmailDraft>) {
    const existing = getDraft(stopId);
    const updated = { ...existing, ...patch };
    const others = emailDrafts.filter((d) => d.stopId !== stopId);
    onEmailDraftsChange([...others, updated]);
  }

  async function copyDraft(stopId: string) {
    const draft = getDraft(stopId);
    const text = `To: ${draft.to}\nSubject: ${draft.subject}\n\n${draft.body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopyStates((prev) => ({ ...prev, [stopId]: 'copied' }));
      setTimeout(() => {
        setCopyStates((prev) => ({ ...prev, [stopId]: 'idle' }));
      }, 2000);
    } catch {
      // Clipboard API might be blocked; silently ignore
    }
  }

  function openMailto(stopId: string) {
    const draft = getDraft(stopId);
    const url =
      `mailto:${encodeURIComponent(draft.to)}` +
      `?subject=${encodeURIComponent(draft.subject)}` +
      `&body=${encodeURIComponent(draft.body)}`;
    window.open(url, '_blank');
  }

  function handleIncludeRequirementsChange(stopId: string, include: boolean) {
    const stop = stops.find((s) => s.id === stopId);
    const result = researchResults[stopId];
    if (!stop || !result || result.status !== 'success') return;
    const existing = getDraft(stopId);
    updateDraft(stopId, {
      includeRequirements: include,
      body: generateEmailBody(stop, result, needs, include),
    });
    void existing; // suppress unused variable
  }

  if (needsEmailStops.length === 0) {
    return (
      <div className="step-panel">
        <div className="step-panel__content">
          <p className="eyebrow">Step 5 of 6</p>
          <h1 className="step-panel__headline">Staff emails</h1>
          <div className="research-success-notice">
            <span className="badge badge--meets">
              <span aria-hidden="true" className="badge__icon">✓</span>
              <span>Meets stated requirements</span>
            </span>
            <p className="sidebar-lede">
              All researched stops appear to meet your requirements. No confirmation emails are needed.
            </p>
          </div>
          <div className="step-panel__actions">
            <button type="button" className="btn-secondary" onClick={onBack}>
              ← Back
            </button>
            <button type="button" className="btn-primary" onClick={onNext}>
              Save &amp; export →
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="step-panel">
      <div className="step-panel__content">
        <p className="eyebrow">Step 5 of 6</p>
        <h1 className="step-panel__headline">Staff emails</h1>
        <p className="step-panel__lede">
          The following stops need confirmation or have conflicts. Review and edit each email draft,
          then copy or use the mailto link.{' '}
          <strong>Emails are not sent automatically.</strong>
        </p>

        <div className="draft-not-sent-banner" role="note">
          <span aria-hidden="true">✉</span>
          <strong>Draft — not sent.</strong> You must copy, edit, and send these yourself.
        </div>

        {needsEmailStops.map((stop) => {
          const result = researchResults[stop.id];
          if (!result || result.status !== 'success') return null;
          const draft = getDraft(stop.id);
          const copyState = copyStates[stop.id] ?? 'idle';

          return (
            <div key={stop.id} className="email-draft-card card">
              <div className="email-draft-header">
                <div>
                  <span className="stop-name">{stop.label}</span>
                  <StatusBadge status={result.assessment.status} />
                </div>
                <span className="draft-not-sent-pill">Draft — not sent</span>
              </div>

              <div className="field">
                <label htmlFor={`to-${stop.id}`} className="field-label">
                  To
                </label>
                {result.contactEmail ? (
                  <input
                    id={`to-${stop.id}`}
                    type="email"
                    value={draft.to}
                    onChange={(e) => updateDraft(stop.id, { to: e.target.value })}
                  />
                ) : (
                  <>
                    <input
                      id={`to-${stop.id}`}
                      type="email"
                      value={draft.to}
                      placeholder="Enter contact email manually"
                      onChange={(e) => updateDraft(stop.id, { to: e.target.value })}
                    />
                    <p className="field-hint">
                      No contact email found automatically.{' '}
                      {result.contactPageUrl ? (
                        <a
                          href={result.contactPageUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          Open contact page ↗
                        </a>
                      ) : stop.officialWebsiteUrl ? (
                        <a
                          href={stop.officialWebsiteUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          Visit venue website ↗
                        </a>
                      ) : null}
                    </p>
                  </>
                )}
              </div>

              <div className="field">
                <label htmlFor={`subject-${stop.id}`} className="field-label">
                  Subject
                </label>
                <input
                  id={`subject-${stop.id}`}
                  type="text"
                  value={draft.subject}
                  onChange={(e) => updateDraft(stop.id, { subject: e.target.value })}
                />
              </div>

              <div className="field">
                <label htmlFor={`body-${stop.id}`} className="field-label">
                  Message
                </label>
                <textarea
                  id={`body-${stop.id}`}
                  rows={12}
                  value={draft.body}
                  onChange={(e) => updateDraft(stop.id, { body: e.target.value })}
                  style={{ fontFamily: 'inherit' }}
                />
              </div>

              <label className="consent-checkbox">
                <input
                  type="checkbox"
                  checked={draft.includeRequirements}
                  onChange={(e) => handleIncludeRequirementsChange(stop.id, e.target.checked)}
                />
                <span>
                  Include my access requirements in the email (opt-in; doorway width / needs listed)
                </span>
              </label>

              <div className="email-draft-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void copyDraft(stop.id)}
                >
                  {copyState === 'copied' ? 'Copied ✓' : 'Copy draft'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => openMailto(stop.id)}
                >
                  Open in email app (mailto:)
                </button>
                {result.contactPageUrl ? (
                  <a
                    href={result.contactPageUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="btn-ghost btn-sm"
                  >
                    Contact page ↗
                  </a>
                ) : null}
              </div>
            </div>
          );
        })}

        <div className="step-panel__actions">
          <button type="button" className="btn-secondary" onClick={onBack}>
            ← Back
          </button>
          <button type="button" className="btn-primary" onClick={onNext}>
            Save &amp; export →
          </button>
        </div>
      </div>
    </div>
  );
}
