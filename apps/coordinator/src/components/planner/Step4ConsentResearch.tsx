import { useRef, useState } from 'react';
import { evaluateEvidence, type EvidenceAssessment } from '@accessrelay/access-engine';
import type { VenueEvidenceRecord } from '@accessrelay/contracts';
import { buildEvidenceRecord, type ResearchApiResult } from '../../lib/research-api.js';
import { researchThroughPlanner, type ResearchPath } from '../../lib/planner-runtime.js';
import { buildProfile } from '../../lib/profile.js';
import type { AccessNeedLevel, PlannerNeed, PlannerStop, RequirementDraft, StopVisit } from '../../types.js';
import { StatusBadge } from '../StatusBadge.js';

type Props = {
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, StopResult>;
  onResultsChange: (results: Record<string, StopResult>) => void;
  onNext: () => void;
  onBack: () => void;
  protocolOpen?: boolean;
  onProtocolOpen?: () => void;
};

export type StopResult =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'success';
      record: VenueEvidenceRecord;
      assessment: EvidenceAssessment;
      contactEmail: string | null;
      contactPageUrl: string | null;
      warnings: string[];
      extractionMode: string;
      retrievedAt: string;
      researchPath: ResearchPath;
    }
  | { status: 'error'; error: string };

// Map PlannerNeed to RequirementDraft for profile building
function needToRequirementDraft(need: PlannerNeed): RequirementDraft | null {
  const enabled = need.level !== 'unknown';
  const required = need.level === 'required';

  switch (need.kind) {
    case 'step_free':
      return { id: need.id, kind: 'step_free', required, enabled };
    case 'min_clear_width_cm': {
      if (!need.value || need.value <= 0) return null;
      return { id: need.id, kind: 'min_clear_width_cm', required, value: need.value, enabled };
    }
    case 'toilet':
      return {
        id: need.id,
        kind: 'toilet_feature',
        required,
        feature: need.feature ?? 'present',
        enabled,
      };
    case 'lift':
      return { id: need.id, kind: 'unassessed', required, text: 'Lift access', enabled };
    case 'parking':
      return { id: need.id, kind: 'unassessed', required, text: 'Accessible parking', enabled };
    case 'ramp':
      return { id: need.id, kind: 'unassessed', required, text: 'Ramp access', enabled };
    case 'unassessed':
      return {
        id: need.id,
        kind: 'unassessed',
        required,
        text: need.text?.trim() || 'Unspecified need',
        enabled,
      };
    default: {
      const _exhaustive: never = need.kind;
      void _exhaustive;
      return null;
    }
  }
}

function buildProfileForStop(needs: PlannerNeed[], stopVisit: StopVisit) {
  const drafts = needs
    .map(needToRequirementDraft)
    .filter((d): d is RequirementDraft => d !== null);
  return buildProfile(drafts, stopVisit);
}

// Determine overall status across stops for Next button
function overallResearchStatus(
  stops: PlannerStop[],
  results: Record<string, StopResult>,
): 'idle' | 'loading' | 'partial' | 'done' {
  const relevant = stops.filter((s) => s.officialWebsiteUrl);
  if (relevant.length === 0) return 'idle';
  const statuses = relevant.map((s) => results[s.id]?.status ?? 'idle');
  if (statuses.every((st) => st === 'success' || st === 'error')) return 'done';
  if (statuses.some((st) => st === 'loading')) return 'loading';
  if (statuses.some((st) => st === 'success' || st === 'error')) return 'partial';
  return 'idle';
}

export function Step4ConsentResearch({
  stops,
  stopVisits,
  needs,
  researchResults,
  onResultsChange,
  onNext,
  onBack,
  onProtocolOpen,
}: Props) {
  const [consentGiven, setConsentGiven] = useState(false);
  const [consentDenied, setConsentDenied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const stopsWithWebsite = stops.filter((s) => s.officialWebsiteUrl);
  const stopsWithoutWebsite = stops.filter((s) => !s.officialWebsiteUrl);
  const researchStatus = overallResearchStatus(stops, researchResults);
  const canContinue = researchStatus === 'done' || researchStatus === 'partial';

  async function runResearch() {
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    // Reset to loading
    const initial: Record<string, StopResult> = {};
    for (const stop of stopsWithWebsite) {
      initial[stop.id] = { status: 'loading' };
    }
    onResultsChange({ ...researchResults, ...initial });

    // Run each stop in sequence to avoid overloading, preserve partial successes
    const updated: Record<string, StopResult> = { ...researchResults, ...initial };

    for (const stop of stopsWithWebsite) {
      if (abort.signal.aborted) break;
      const stopVisit = stopVisits[stops.indexOf(stop)];
      if (!stop.officialWebsiteUrl) continue;

      const researched = await researchThroughPlanner(
        {
          officialWebsiteUrl: stop.officialWebsiteUrl,
          placeId: stop.placeId,
          venueName: stop.label,
          visitDate: stopVisit?.date,
        },
        abort.signal,
      );
      const response = researched.response;

      if (abort.signal.aborted) break;

      if (!response.ok) {
        updated[stop.id] = { status: 'error', error: response.error };
        onResultsChange({ ...updated });
        continue;
      }

      const result: ResearchApiResult = response.result;
      const record = buildEvidenceRecord(stop, result);

      const visitForStop = stopVisit ?? stopVisits[0];
      let assessment: EvidenceAssessment;
      if (visitForStop) {
        const profile = buildProfileForStop(needs, visitForStop);
        const evaluationTime = new Date().toISOString();
        assessment = evaluateEvidence(record, profile, evaluationTime);
      } else {
        // Fallback: empty profile
        assessment = {
          venueId: stop.label,
          evaluatedAt: new Date().toISOString(),
          status: 'unknown',
          checks: [],
          caveats: ['No visit window available for evaluation.'],
        };
      }

      updated[stop.id] = {
        status: 'success',
        record,
        assessment,
        contactEmail: result.contactEmail,
        contactPageUrl: result.contactPageUrl,
        warnings: result.warnings,
        extractionMode: result.extractionMode,
        retrievedAt: result.pagesFetched[0]?.retrievedAt ?? new Date().toISOString(),
        researchPath: researched.path,
      };
      onResultsChange({ ...updated });
    }
  }

  function retryStop(stop: PlannerStop) {
    const updated = { ...researchResults };
    delete updated[stop.id];
    onResultsChange(updated);
    // Re-run just this stop
    const idx = stopsWithWebsite.indexOf(stop);
    if (idx >= 0) {
      void runSingleStop(stop, updated);
    }
  }

  async function runSingleStop(stop: PlannerStop, base: Record<string, StopResult>) {
    if (!stop.officialWebsiteUrl) return;
    const updated = { ...base, [stop.id]: { status: 'loading' as const } };
    onResultsChange(updated);

    const stopVisit = stopVisits[stops.indexOf(stop)];
    const researched = await researchThroughPlanner({
      officialWebsiteUrl: stop.officialWebsiteUrl,
      placeId: stop.placeId,
      venueName: stop.label,
      visitDate: stopVisit?.date,
    });
    const response = researched.response;

    if (!response.ok) {
      onResultsChange({ ...updated, [stop.id]: { status: 'error', error: response.error } });
      return;
    }

    const result = response.result;
    const record = buildEvidenceRecord(stop, result);
    const visitForStop = stopVisit ?? stopVisits[0];
    let assessment: EvidenceAssessment;
    if (visitForStop) {
      const profile = buildProfileForStop(needs, visitForStop);
      assessment = evaluateEvidence(record, profile, new Date().toISOString());
    } else {
      assessment = {
        venueId: stop.label,
        evaluatedAt: new Date().toISOString(),
        status: 'unknown',
        checks: [],
        caveats: ['No visit window available.'],
      };
    }

    onResultsChange({
      ...updated,
      [stop.id]: {
        status: 'success',
        record,
        assessment,
        contactEmail: result.contactEmail,
        contactPageUrl: result.contactPageUrl,
        warnings: result.warnings,
        extractionMode: result.extractionMode,
        retrievedAt: result.pagesFetched[0]?.retrievedAt ?? new Date().toISOString(),
        researchPath: researched.path,
      },
    });
  }

  return (
    <div className="step-panel">
      <div className="step-panel__content">
        <p className="eyebrow">Step 4 of 6</p>
        <h1 className="step-panel__headline">Consent &amp; research</h1>
        <p className="step-panel__lede">
          AccessRelay will contact these venues&rsquo; official websites to look for published
          accessibility information. <strong>Zero personal measurements are sent.</strong>
        </p>
        <p className="sidebar-lede" role="note">
          Ordinary venue websites are researched as <strong>public web sources</strong> by
          AccessRelay. They are <strong>not</strong> running AccessRelay agents and have not
          endorsed this tool. Agentic peer venues (demo publishers) remain available under{' '}
          <code>?demo=1</code>.
        </p>

        <p className="travel-notice" role="note">
          <span aria-hidden="true">ℹ</span>
          <span>
            <strong>Travel between venues is not checked.</strong> Check pavements, crossings,
            distance, and transport separately.
          </span>
        </p>

        {/* Consent panel */}
        {!consentGiven ? (
          <div className="consent-panel" aria-labelledby="consent-panel-heading">
            <h2 id="consent-panel-heading" className="consent-panel__heading">
              Websites to contact
            </h2>
            {stopsWithWebsite.length > 0 ? (
              <ul className="consent-url-list">
                {stopsWithWebsite.map((stop) => (
                  <li key={stop.id} className="consent-url-item">
                    <strong>{stop.label}</strong>
                    <br />
                    <code>{stop.officialWebsiteUrl}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sidebar-lede">
                None of your stops have an official website URL. You can still continue and add
                notes manually.
              </p>
            )}

            {stopsWithoutWebsite.length > 0 ? (
              <p className="sidebar-lede" style={{ marginTop: '0.75rem' }}>
                <strong>{stopsWithoutWebsite.map((s) => s.label).join(', ')}</strong> will be
                skipped (no website URL). You can go back to Step 2 to add one.
              </p>
            ) : null}

            <div className="consent-payload-preview">
              <p className="eyebrow" style={{ marginBottom: '0.35rem' }}>
                What is sent
              </p>
              <ul className="consent-payload-list">
                <li>Official venue website URL</li>
                <li>Google Place ID (if available)</li>
                <li>Venue name</li>
                <li>Visit date (not personal)</li>
              </ul>
              <p className="consent-payload-not-sent">
                <strong>Not sent:</strong> doorway widths, toilet requirements, medical information,
                or any personal data.
              </p>
            </div>

            {stopsWithWebsite.length > 0 ? (
              <div className="step-panel__actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setConsentDenied(true)}
                >
                  Do not contact these sites
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setConsentDenied(false);
                    setConsentGiven(true);
                    void runResearch();
                  }}
                >
                  Approve &amp; start research
                </button>
              </div>
            ) : null}
            {consentDenied ? (
              <p className="sidebar-lede" role="status">
                No research requests were sent. You can still go back and edit stops.
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Research results */}
        {consentGiven ? (
          <div className="research-results">
            <ol className="research-stop-list" aria-label="Research results">
              {stops.map((stop, idx) => {
                const result = researchResults[stop.id];

                return (
                  <li key={stop.id} className="research-stop-item">
                    <div className="research-stop-header">
                      <span className="stop-number" aria-hidden="true">
                        {idx + 1}
                      </span>
                      <div>
                        <span className="stop-name">{stop.label}</span>
                        {stop.address ? (
                          <span className="stop-sub">{stop.address}</span>
                        ) : null}
                      </div>
                    </div>

                    {!stop.officialWebsiteUrl ? (
                      <div className="research-stop-no-url">
                        <span className="badge badge--unknown">
                          <span aria-hidden="true" className="badge__icon">!</span>
                          <span>Needs confirmation</span>
                        </span>
                        <span className="stop-sub">No official website — skipped</span>
                      </div>
                    ) : !result || result.status === 'idle' ? (
                      <span className="stop-sub">Waiting…</span>
                    ) : result.status === 'loading' ? (
                      <div className="research-loading" role="status" aria-live="polite">
                        <span className="status-dot status-dot--busy" aria-hidden="true" />
                        <span>Researching {stop.label}…</span>
                      </div>
                    ) : result.status === 'error' ? (
                      <div className="research-error">
                        <span className="badge badge--conflicts">
                          <span aria-hidden="true" className="badge__icon">✕</span>
                          <span>Research failed</span>
                        </span>
                        <p className="inline-error" style={{ margin: '0.5rem 0' }}>
                          {result.error}
                        </p>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => retryStop(stop)}
                        >
                          Retry
                        </button>
                      </div>
                    ) : (
                      <div className="research-success">
                        <div className="research-status-row">
                          <StatusBadge status={result.assessment.status} />
                          <span className="source-type-badge">
                            {result.researchPath === 'agent-runtime'
                              ? 'accessrelay_planner runtime'
                              : 'Deterministic fallback'}
                          </span>
                          <span className="source-type-badge">
                            {result.extractionMode === 'gemini_grounded'
                              ? 'AI grounded'
                              : 'Heuristic'}
                          </span>
                        </div>

                        {/* Source links */}
                        <div className="research-sources">
                          <span className="stop-sub">
                            Retrieved:{' '}
                            <time dateTime={result.retrievedAt}>
                              {new Date(result.retrievedAt).toLocaleString()}
                            </time>
                          </span>
                          {result.record.websiteUri ? (
                            <a
                              href={result.record.websiteUri}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="source-link"
                            >
                              Official website ↗
                            </a>
                          ) : null}
                        </div>

                        {/* Claims */}
                        {result.record.claims.length > 0 ? (
                          <ul className="claim-list" aria-label={`Claims for ${stop.label}`}>
                            {result.record.claims.slice(0, 6).map((claim, ci) => (
                              <li key={ci} className="claim-item">
                                <span
                                  className={`check-icon check-icon--${
                                    claim.state === 'known' ? 'meets' : 'unknown'
                                  }`}
                                  aria-hidden="true"
                                >
                                  {claim.state === 'known' ? '✓' : '?'}
                                </span>
                                <div>
                                  <span className="claim-property">{claim.property}</span>
                                  {claim.supportingQuote ? (
                                    <q className="claim-quote">{claim.supportingQuote.slice(0, 120)}</q>
                                  ) : null}
                                  <div className="claim-meta">
                                    <span className="source-type-badge source-type-badge--sm">
                                      {claim.sourceType}
                                    </span>
                                    {claim.observedOrPublishedAt ? (
                                      <span className="stop-sub">
                                        Published:{' '}
                                        <time dateTime={claim.observedOrPublishedAt}>
                                          {new Date(claim.observedOrPublishedAt).toLocaleDateString()}
                                        </time>
                                      </span>
                                    ) : (
                                      <span className="stop-sub">
                                        Retrieved:{' '}
                                        <time dateTime={claim.retrievedAt}>
                                          {new Date(claim.retrievedAt).toLocaleDateString()}
                                        </time>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </li>
                            ))}
                            {result.record.claims.length > 6 ? (
                              <li className="stop-sub">
                                …and {result.record.claims.length - 6} more claims
                              </li>
                            ) : null}
                          </ul>
                        ) : (
                          <p className="stop-sub">No accessibility claims found on this website.</p>
                        )}

                        {/* Caveats */}
                        {result.assessment.caveats.length > 0 ? (
                          <ul className="caveats-list">
                            {result.assessment.caveats.map((c, ci) => (
                              <li key={ci} className="caveat-item">
                                {c}
                              </li>
                            ))}
                          </ul>
                        ) : null}

                        {/* Warnings */}
                        {result.warnings.length > 0 ? (
                          <details className="research-warnings">
                            <summary>Research warnings ({result.warnings.length})</summary>
                            <ul>
                              {result.warnings.map((w, wi) => (
                                <li key={wi}>{w}</li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        ) : null}

        {/* Protocol Inspector secondary */}
        {consentGiven ? (
          <div className="privacy-footer-row">
            <p className="privacy-footer">
              Your access needs were not sent. Only public venue identifiers and URLs were used.
            </p>
            {onProtocolOpen ? (
              <button
                type="button"
                className="btn-ghost btn-sm protocol-trigger"
                onClick={onProtocolOpen}
              >
                Protocol Inspector
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="step-panel__actions">
          <button type="button" className="btn-secondary" onClick={onBack}>
            ← Back
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!canContinue && stopsWithWebsite.length > 0}
            onClick={onNext}
          >
            {canContinue || stopsWithWebsite.length === 0
              ? 'Draft staff emails →'
              : 'Waiting for research…'}
          </button>
        </div>
      </div>
    </div>
  );
}
