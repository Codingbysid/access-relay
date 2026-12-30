import { useEffect, useMemo, useRef, useState } from 'react';
import {
  generateDraftForStop,
  generateEmailBody,
  reconcileDraft,
  regenerateDraft,
  type DraftReconciliation,
} from '../../lib/email-draft.js';
import type { StaffReplyLog } from '@accessrelay/contracts';
import { repliesForStop } from '../../lib/staff-replies.js';
import type { StopAssessmentView } from '../../lib/stop-assessment.js';
import type { WebFallbackDecisionMap } from '../../lib/web-fallback-decisions.js';
import { StaffReplyControl } from './StaffReplyControl.js';
import type { PlannerNeed, PlannerStop, StopEmailDraft } from '../../types.js';
import type { StopResult } from './Step4ConsentResearch.js';
import { StatusBadge } from '../StatusBadge.js';

type Props = {
  stops: PlannerStop[];
  needs: PlannerNeed[];
  researchResults: Record<string, StopResult>;
  /** Derived assessments for the current needs and visit windows. */
  assessments: Record<string, StopAssessmentView>;
  emailDrafts: StopEmailDraft[];
  onEmailDraftsChange: (drafts: StopEmailDraft[]) => void;
  /** Staff replies logged locally by the visitor (never uploaded). */
  staffReplies?: StaffReplyLog[];
  onStaffReplyAdd?: (reply: StaffReplyLog) => void;
  onStaffReplyRemove?: (replyId: string) => void;
  webFallbackDecisions?: WebFallbackDecisionMap;
  onNext: () => void;
  onBack: () => void;
};

type CopyState = 'idle' | 'copied' | 'failed';

export function Step5EmailDraft({
  stops,
  needs,
  researchResults,
  assessments,
  emailDrafts,
  onEmailDraftsChange,
  staffReplies = [],
  onStaffReplyAdd,
  onStaffReplyRemove,
  webFallbackDecisions = {},
  onNext,
  onBack,
}: Props) {
  const [copyStates, setCopyStates] = useState<Record<string, CopyState>>({});
  const bodyRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  const needsEmailStops = stops.filter((stop) => {
    const view = assessments[stop.id];
    const result = researchResults[stop.id];
    if (!view || !result || result.status !== 'success') return false;
    return view.assessment.status !== 'meets';
  });

  // A stop that a logged staff reply moved to "meets" stays listed (without a draft) so the
  // visitor can still see the result and correct or remove the reply.
  const listedStops = stops.filter((stop) => {
    const result = researchResults[stop.id];
    if (!assessments[stop.id] || !result || result.status !== 'success') return false;
    return needsEmailStops.includes(stop) || repliesForStop(staffReplies, stop.id).length > 0;
  });

  // Reconcile stored drafts with the CURRENT assessments. Unedited drafts follow the newest
  // suggestion; hand-edited drafts are kept verbatim and flagged when the suggestion moved.
  const reconciliations = useMemo(() => {
    const out: Record<string, DraftReconciliation & { freshBody: string }> = {};
    for (const stop of needsEmailStops) {
      const result = researchResults[stop.id];
      const view = assessments[stop.id];
      if (!result || result.status !== 'success' || !view) continue;
      const source = { status: 'success' as const, assessment: view.assessment, contactEmail: result.contactEmail };
      const existing = emailDrafts.find((d) => d.stopId === stop.id);
      const generated = generateDraftForStop(stop, source, needs, webFallbackDecisions);
      const freshBody = generateEmailBody(
        stop,
        source,
        needs,
        existing?.includeRequirements ?? false,
        webFallbackDecisions,
      );
      out[stop.id] = { ...reconcileDraft(existing, generated, freshBody), freshBody };
    }
    return out;
    // needsEmailStops derives from the inputs listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stops, needs, researchResults, assessments, emailDrafts, webFallbackDecisions]);

  useEffect(() => {
    const next = [...emailDrafts];
    let changed = false;
    for (const [stopId, rec] of Object.entries(reconciliations)) {
      const idx = next.findIndex((d) => d.stopId === stopId);
      const current = idx >= 0 ? next[idx] : undefined;
      if (!current || current.body !== rec.draft.body || current.generatedBody !== rec.draft.generatedBody) {
        if (idx >= 0) next[idx] = rec.draft;
        else next.push(rec.draft);
        changed = true;
      }
    }
    if (changed) onEmailDraftsChange(next);
  }, [reconciliations, emailDrafts, onEmailDraftsChange]);

  function getDraft(stopId: string): StopEmailDraft {
    return (
      emailDrafts.find((d) => d.stopId === stopId) ??
      reconciliations[stopId]?.draft ?? {
        stopId,
        to: '',
        subject: '',
        body: '',
        includeRequirements: false,
      }
    );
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
      if (!navigator.clipboard) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(text);
      setCopyStates((prev) => ({ ...prev, [stopId]: 'copied' }));
      setTimeout(() => {
        setCopyStates((prev) => ({ ...prev, [stopId]: 'idle' }));
      }, 2000);
    } catch {
      setCopyStates((prev) => ({ ...prev, [stopId]: 'failed' }));
      const area = bodyRefs.current[stopId];
      if (area) {
        area.focus();
        area.select();
      }
    }
  }

  function handleIncludeRequirementsChange(stopId: string, include: boolean) {
    const rec = reconciliations[stopId];
    const stop = stops.find((s) => s.id === stopId);
    const result = researchResults[stopId];
    const view = assessments[stopId];
    if (!stop || !result || result.status !== 'success' || !view) return;
    const freshBody = generateEmailBody(
      stop,
      { status: 'success', assessment: view.assessment, contactEmail: result.contactEmail },
      needs,
      include,
      webFallbackDecisions,
    );
    if (rec?.edited) {
      // Keep the visitor's own words; the Regenerate button applies the new suggestion.
      updateDraft(stopId, { includeRequirements: include });
    } else {
      updateDraft(stopId, { includeRequirements: include, body: freshBody, generatedBody: freshBody });
    }
  }

  function handleRegenerate(stopId: string) {
    const rec = reconciliations[stopId];
    if (!rec) return;
    onEmailDraftsChange([
      ...emailDrafts.filter((d) => d.stopId !== stopId),
      regenerateDraft(getDraft(stopId), rec.freshBody),
    ]);
  }

  if (listedStops.length === 0) {
    return (
      <div className="step-panel">
        <div className="step-panel__content">
          <p className="eyebrow">Step 5 of 6</p>
          <h1 className="step-panel__headline">Staff emails</h1>
          <div className="research-success-notice">
            <StatusBadge status="meets" />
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

        {listedStops.map((stop) => {
          const result = researchResults[stop.id];
          const view = assessments[stop.id];
          if (!result || result.status !== 'success' || !view) return null;
          const draft = getDraft(stop.id);
          const rec = reconciliations[stop.id];
          const copyState = copyStates[stop.id] ?? 'idle';
          const domainMismatch = result.emailDomainMatchesWebsite === false && Boolean(draft.to);
          const staffControl =
            onStaffReplyAdd && onStaffReplyRemove ? (
              <StaffReplyControl
                stopId={stop.id}
                stopLabel={stop.label}
                replies={repliesForStop(staffReplies, stop.id)}
                onAdd={onStaffReplyAdd}
                onRemove={onStaffReplyRemove}
              />
            ) : null;

          if (view.assessment.status === 'meets') {
            return (
              <div key={stop.id} className="email-draft-card card" data-testid={`staff-confirmed-${stop.id}`}>
                <div className="email-draft-header">
                  <div>
                    <span className="stop-name">{stop.label}</span>
                    <StatusBadge status={view.assessment.status} />
                  </div>
                </div>
                <p className="field-hint">
                  Your logged staff reply means no confirmation email is needed for this stop.
                </p>
                {staffControl}
              </div>
            );
          }

          return (
            <div key={stop.id} className="email-draft-card card">
              <div className="email-draft-header">
                <div>
                  <span className="stop-name">{stop.label}</span>
                  <StatusBadge status={view.assessment.status} />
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
                {rec?.outdated ? (
                  <div className="draft-outdated" role="status">
                    <p>
                      Your research or needs changed after you edited this message. Your text is
                      unchanged and may be out of date.
                    </p>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => handleRegenerate(stop.id)}
                    >
                      Replace with updated suggestion (discards my edits)
                    </button>
                  </div>
                ) : null}
                <textarea
                  id={`body-${stop.id}`}
                  ref={(el) => {
                    bodyRefs.current[stop.id] = el;
                  }}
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
                    `mailto:${encodeURIComponent(draft.to.trim()).replace(/%40/g, '@')}` +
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
              {copyState === 'failed' ? (
                <p className="inline-error" role="alert">
                  Couldn&rsquo;t copy automatically &mdash; the message text is selected above.
                  Press Ctrl/Cmd+C to copy it, then add the To and Subject yourself.
                </p>
              ) : null}
              {staffControl}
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
