import { useState } from 'react';
import { generateDraftForStop, generateEmailBody } from '../../lib/email-draft.js';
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
    return emailDrafts.find((d) => d.stopId === stopId) ?? generateDraftForStopId(stopId);
  }

  function generateDraftForStopId(stopId: string): StopEmailDraft {
    const stop = stops.find((s) => s.id === stopId);
    const result = researchResults[stopId];
    if (!stop || !result || result.status !== 'success') {
      return { stopId, to: '', subject: '', body: '', includeRequirements: false };
    }
    return generateDraftForStop(stop, result, needs);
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

  function handleIncludeRequirementsChange(stopId: string, include: boolean) {
    const stop = stops.find((s) => s.id === stopId);
    const result = researchResults[stopId];
    if (!stop || !result || result.status !== 'success') return;
    updateDraft(stopId, {
      includeRequirements: include,
      body: generateEmailBody(stop, result, needs, include),
    });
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
          const domainMismatch = result.emailDomainMatchesWebsite === false && Boolean(draft.to);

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
                <input
                  id={`to-${stop.id}`}
                  className="input"
                  type="email"
                  value={draft.to}
                  placeholder={result.contactEmail ? undefined : 'Enter contact email manually'}
                  onChange={(e) => updateDraft(stop.id, { to: e.target.value })}
                  aria-describedby={domainMismatch ? `to-warn-${stop.id}` : undefined}
                />
                {domainMismatch ? (
                  <p id={`to-warn-${stop.id}`} className="inline-error" role="status">
                    Check this address before sending — its domain differs from the venue&apos;s website.
                  </p>
                ) : null}
                {!result.contactEmail ? (
                  <p className="field-hint">
                    No contact email found automatically.{' '}
                    {result.contactPageUrl ? (
                      <a href={result.contactPageUrl} target="_blank" rel="noreferrer noopener">
                        Open contact page ↗
                      </a>
                    ) : stop.officialWebsiteUrl ? (
                      <a href={stop.officialWebsiteUrl} target="_blank" rel="noreferrer noopener">
                        Visit venue website ↗
                      </a>
                    ) : null}
                  </p>
                ) : null}
              </div>

              <div className="field">
                <label htmlFor={`subject-${stop.id}`} className="field-label">
                  Subject
                </label>
                <input
                  id={`subject-${stop.id}`}
                  className="input"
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
                  className="input"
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
                <span>Include my doorway width and personal access notes in this email (opt-in)</span>
              </label>

              <div className="email-draft-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void copyDraft(stop.id)}
                >
                  {copyState === 'copied' ? 'Copied ✓' : 'Copy draft'}
                </button>
                <span className="sr-only" role="status" aria-live="polite">
                  {copyState === 'copied' ? 'Draft copied to clipboard' : ''}
                </span>
                <a
                  className="btn-secondary"
                  href={
                    `mailto:${encodeURIComponent(draft.to)}` +
                    `?subject=${encodeURIComponent(draft.subject)}` +
                    `&body=${encodeURIComponent(draft.body)}`
                  }
                >
                  Open in email app (mailto:)
                </a>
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
