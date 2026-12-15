import { useEffect, useRef, useState } from 'react';
import type { EvidenceClaim, StaffReplyLog, VenueEvidenceRecord } from '@accessrelay/contracts';
import { hoursForVisitDay, visitOutsidePublishedHours } from '../../lib/opening-hours.js';
import { mergePlacesClaims } from '../../lib/places-evidence.js';
import { buildEvidenceRecord, type ResearchApiResult } from '../../lib/research-api.js';
import { researchThroughPlanner, type ResearchPath } from '../../lib/planner-runtime.js';
import { labelForStoredPath, summarizeTraces, type AgentExecutionTrace } from '../../lib/agent-trace.js';
import { AgentTracePanel } from '../AgentTracePanel.js';
import { needLabel, reasonPlainEnglish, STAFF_REPLY_BADGE } from '../../lib/need-labels.js';
import { repliesForStop } from '../../lib/staff-replies.js';
import { StaffReplyControl } from './StaffReplyControl.js';
import {
  brandWideCaveat,
  researchedForStop,
  type ResearchedFor,
  type StopAssessmentView,
} from '../../lib/stop-assessment.js';
import { listingWarningsForStop } from '../../lib/places-evidence.js';
import type { PlannerNeed, PlannerStop, StopVisit } from '../../types.js';
import { StatusBadge } from '../StatusBadge.js';

type Props = {
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, StopResult>;
  /** Derived (never stored) per-stop assessments for the CURRENT needs and visit windows. */
  assessments: Record<string, StopAssessmentView>;
  onResultsChange: (results: Record<string, StopResult>) => void;
  /** Agent Execution Traces by stop id. Held in memory only (never persisted). */
  traces?: Record<string, AgentExecutionTrace>;
  onTraceChange?: (stopId: string, trace: AgentExecutionTrace) => void;
  /** Staff replies logged locally by the visitor (never uploaded). */
  staffReplies?: StaffReplyLog[];
  onStaffReplyAdd?: (reply: StaffReplyLog) => void;
  onStaffReplyRemove?: (replyId: string) => void;
  onNext: () => void;
  onBack: () => void;
  protocolOpen?: boolean;
  onProtocolOpen?: () => void;
};

export type StopResult =
  | { status: 'idle' }
  | { status: 'loading'; startedAt: string }
  | {
      status: 'success';
      record: VenueEvidenceRecord;
      /** Public inputs the research used; compared with the current plan to flag staleness. */
      researchedFor?: ResearchedFor;
      contactEmail: string | null;
      contactPageUrl: string | null;
      warnings: string[];
      extractionMode: string;
      retrievedAt: string;
      researchPath: ResearchPath;
      emailDomainMatchesWebsite: boolean | null;
    }
  | { status: 'error'; error: string };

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

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item === undefined) return;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

function ResearchTimer({ startedAt }: { startedAt: string }) {
  const [seconds, setSeconds] = useState(() =>
    Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000)),
  );
  useEffect(() => {
    const id = window.setInterval(() => {
      setSeconds(Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);
  const stage =
    seconds < 4 ? 'Fetching official website…' : 'Checking published access facts…';
  return (
    <div className="research-loading" role="status" aria-live="polite">
      <span className="status-dot status-dot--busy" aria-hidden="true" />
      <span>
        {stage} ({seconds}s)
      </span>
    </div>
  );
}

function sourceBadge(claim: EvidenceClaim | undefined): string {
  if (!claim) return '';
  if (claim.sourceType === 'staff_reply_logged_by_user') return STAFF_REPLY_BADGE;
  if (claim.sourceType === 'google_places') return 'Google Places listing';
  if (claim.extractionMethod === 'gemini_grounded') return 'Official website · AI grounded';
  if (claim.extractionMethod === 'heuristic_fallback') return 'Official website · Keyword fallback';
  return 'Official website';
}

/** `AI grounded` is only shown when verified Gemini claims exist; everything else is labelled honestly. */
export function extractionBadgeLabel(mode: string): string {
  switch (mode) {
    case 'gemini_grounded':
      return 'AI grounded';
    case 'mixed':
      return 'AI grounded + keyword fallback';
    case 'heuristic_fallback':
      return 'Keyword fallback';
    case 'ai_disabled':
      return 'Keyword matching (AI off)';
    case 'none':
      return 'No claims extracted';
    default:
      return 'Keyword fallback';
  }
}

function fallbackNotice(mode: string): string | null {
  switch (mode) {
    case 'heuristic_fallback':
      return 'AI extraction returned no verified claims, so these results come from strict keyword matching of the venue pages.';
    case 'mixed':
      return 'Some findings are AI grounded and some come from strict keyword matching; each finding below says which.';
    case 'ai_disabled':
      return 'AI extraction is off, so these results come from strict keyword matching of the venue pages.';
    case 'none':
      return 'No accessibility claims could be extracted from the venue pages.';
    default:
      return null;
  }
}

export function Step4ConsentResearch({
  stops,
  stopVisits,
  needs,
  researchResults,
  assessments,
  onResultsChange,
  traces = {},
  onTraceChange,
  staffReplies = [],
  onStaffReplyAdd,
  onStaffReplyRemove,
  onNext,
  onBack,
  onProtocolOpen,
}: Props) {
  const [consentGiven, setConsentGiven] = useState(
    () => Object.values(researchResults).some((r) => r.status === 'success' || r.status === 'error'),
  );
  const [consentDenied, setConsentDenied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const resultsRef = useRef(researchResults);
  resultsRef.current = researchResults;

  const stopsWithWebsite = stops.filter((s) => s.officialWebsiteUrl);
  const stopsWithoutWebsite = stops.filter((s) => !s.officialWebsiteUrl);
  const researchStatus = overallResearchStatus(stops, researchResults);
  const canContinue = researchStatus === 'done' || researchStatus === 'partial';

  async function researchOneStop(stop: PlannerStop, abort: AbortController): Promise<StopResult> {
    if (!stop.officialWebsiteUrl) return { status: 'error', error: 'No official website.' };
    const stopVisit = stopVisits.find((v) => v.stopId === stop.id) ?? stopVisits[stops.indexOf(stop)];
    const researched = await researchThroughPlanner(
      {
        officialWebsiteUrl: stop.officialWebsiteUrl,
        placeId: stop.placeId,
        venueName: stop.label,
        visitDate: stopVisit?.date,
      },
      abort.signal,
    );
    onTraceChange?.(stop.id, researched.trace);
    const response = researched.response;
    if (!response.ok) return { status: 'error', error: response.error };

    const result: ResearchApiResult = response.result;
    const record = mergePlacesClaims(buildEvidenceRecord(stop, result), stop);
    return {
      status: 'success',
      record,
      researchedFor: researchedForStop(stop, stopVisit),
      contactEmail: result.contactEmail,
      contactPageUrl: result.contactPageUrl,
      warnings: result.warnings,
      extractionMode: result.extractionMode,
      retrievedAt:
        result.pagesFetched[0]?.retrievedAt ?? result.retrievedAt ?? new Date().toISOString(),
      researchPath: researched.path,
      emailDomainMatchesWebsite: result.emailDomainMatchesWebsite ?? null,
    };
  }

  async function runResearch() {
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    const startedAt = new Date().toISOString();
    const initial: Record<string, StopResult> = { ...resultsRef.current };
    for (const stop of stopsWithWebsite) {
      initial[stop.id] = { status: 'loading', startedAt };
    }
    onResultsChange(initial);

    await mapPool(stopsWithWebsite, 2, async (stop) => {
      if (abort.signal.aborted) return;
      const next = await researchOneStop(stop, abort);
      const merged = { ...resultsRef.current, [stop.id]: next };
      resultsRef.current = merged;
      onResultsChange(merged);
    });
  }

  function retryStop(stop: PlannerStop) {
    const abort = abortRef.current ?? new AbortController();
    abortRef.current = abort;
    onResultsChange({
      ...resultsRef.current,
      [stop.id]: { status: 'loading', startedAt: new Date().toISOString() },
    });
    void researchOneStop(stop, abort).then((next) => {
      onResultsChange({ ...resultsRef.current, [stop.id]: next });
    });
  }

  return (
    <div className="step-panel">
      <div className="step-panel__content">
        <p className="eyebrow">Step 4 of 6</p>
        <h1 className="step-panel__headline">Consent &amp; research</h1>
        <p className="step-panel__lede">
          AccessRelay will look at these venues&rsquo; official websites for published
          accessibility information. <strong>Zero personal measurements are sent.</strong>
        </p>
        <p className="sidebar-lede" role="note">
          Ordinary venue websites are researched as <strong>public web sources</strong>. They have
          not endorsed this tool.
        </p>

        <p className="travel-notice" role="note">
          <span aria-hidden="true">ℹ</span>
          <span>
            <strong>Travel between venues is not checked.</strong> Check pavements, crossings,
            distance, and transport separately.
          </span>
        </p>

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

        {consentGiven ? (
          <div className="research-results">
            <ol className="research-stop-list" aria-label="Research results">
              {stops.map((stop, idx) => {
                const result = researchResults[stop.id];
                const visit = stopVisits.find((v) => v.stopId === stop.id) ?? stopVisits[idx];
                const hours = visit
                  ? hoursForVisitDay(stop.openingHours, visit.date, visit.timeZone)
                  : null;
                const hoursConflict =
                  visit &&
                  visitOutsidePublishedHours(
                    stop.openingHours,
                    visit.date,
                    visit.startTime,
                    visit.endTime,
                    visit.timeZone,
                  );
                const listingWarnings = listingWarningsForStop(stop);
                const view = assessments[stop.id];
                const visibleCaveats = (view?.assessment.caveats ?? []).filter(
                  (c) => !(stop.websiteIsBrandWide && c === brandWideCaveat(stop.label)),
                );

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
                        {hours ? (
                          <span className="stop-sub">
                            Hours on your visit day: {hours}
                            {hoursConflict ? ' — your times fall outside published hours.' : ''}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {stop.websiteIsBrandWide ? (
                      <p className="listing-warning" role="note">
                        The website listed for {stop.label} is a brand-wide homepage. Anything found
                        there may describe the organisation rather than this branch
                        {stop.address ? ` (${stop.address})` : ''} &mdash; confirm with the branch.
                      </p>
                    ) : null}
                    {listingWarnings.map((warning) => (
                      <p key={warning} className="listing-warning" role="alert">
                        {warning}
                      </p>
                    ))}

                    {!stop.officialWebsiteUrl ? (
                      <div className="research-stop-no-url">
                        <span className="badge badge--unknown">
                          <span aria-hidden="true" className="badge__icon">!</span>
                          <span>Not researched yet</span>
                        </span>
                        <span className="stop-sub">No official website — skipped</span>
                      </div>
                    ) : !result || result.status === 'idle' ? (
                      <span className="stop-sub">Not researched yet</span>
                    ) : result.status === 'loading' ? (
                      <ResearchTimer startedAt={result.startedAt} />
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
                    ) : !view ? null : (
                      <div className="research-success">
                        {view.needsRefresh ? (
                          <div className="stale-evidence-banner" role="status">
                            <p>
                              <strong>Research may be out of date.</strong>{' '}
                              {view.staleReasons.join(' ')}
                            </p>
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              onClick={() => retryStop(stop)}
                            >
                              Refresh research for {stop.label}
                            </button>
                          </div>
                        ) : null}
                        <div className="research-status-row">
                          <StatusBadge status={view.assessment.status} />
                          <span className="source-type-badge">
                            {labelForStoredPath(result.researchPath)}
                          </span>
                          <span className="source-type-badge">
                            {extractionBadgeLabel(result.extractionMode)}
                          </span>
                        </div>
                        {view.fetchStatus === 'blocked_by_site' || view.fetchStatus === 'unreachable' ? (
                          <div className="research-blocked-notice" role="status">
                            <p>
                              <strong>
                                {view.fetchStatus === 'blocked_by_site'
                                  ? 'This website blocks automated access checks.'
                                  : 'This website could not be reached automatically.'}
                              </strong>{' '}
                              {stop.officialWebsiteUrl ? (
                                <>
                                  Open{' '}
                                  <a
                                    href={stop.officialWebsiteUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-action-link"
                                  >
                                    the official website
                                  </a>{' '}
                                  directly to read their access details, or use <strong>Step 5</strong> to
                                  email venue staff.
                                </>
                              ) : (
                                <>
                                  Use <strong>Step 5</strong> to email venue staff directly.
                                </>
                              )}
                            </p>
                          </div>
                        ) : fallbackNotice(result.extractionMode) ? (
                          <p className="caveat-item" role="note">
                            {fallbackNotice(result.extractionMode)}
                          </p>
                        ) : null}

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

                        {needs.every((n) => n.level === 'unknown') ? (
                          <p className="stop-sub" role="note" data-testid="no-needs-selected-hint">
                            No specific access requirements were selected in Step 3 &mdash; go back to
                            Step 3 to check individual needs.
                          </p>
                        ) : null}
                        <ul className="need-breakdown" aria-label={`Per-need findings for ${stop.label}`}>
                          {needs
                            .filter((n) => n.level !== 'unknown')
                            .map((need) => {
                              const check = view.assessment.checks.find(
                                (c) => c.requirementId === need.id,
                              );
                              const claim =
                                check && check.claimIndices[0] !== undefined
                                  ? view.claims[check.claimIndices[0]]
                                  : undefined;
                              const status = check?.status ?? 'unknown';
                              const isNote = need.kind === 'unassessed';
                              const label = isNote
                                ? 'Noted — not assessed'
                                : status === 'meets'
                                  ? 'Meets'
                                  : status === 'conflicts'
                                    ? 'Conflicts'
                                    : 'Needs confirmation';
                              return (
                                <li key={need.id} className={`need-breakdown__row need-breakdown__row--${status}`}>
                                  <div className="need-breakdown__head">
                                    <span className="need-breakdown__name">{needLabel(need)}</span>
                                    <span className={`badge badge--${isNote ? 'unknown' : status}`}>
                                      {label}
                                    </span>
                                  </div>
                                  <p className="need-breakdown__reason">
                                    {reasonPlainEnglish(check, need, view.claims, view.fetchStatus)}
                                  </p>
                                  {claim?.supportingQuote ? (
                                    <q className="claim-quote">{claim.supportingQuote}</q>
                                  ) : null}
                                  <div className="claim-meta">
                                    {claim ? (
                                      <span className="source-type-badge source-type-badge--sm">
                                        {sourceBadge(claim)}
                                      </span>
                                    ) : isNote ? (
                                      <span className="stop-sub">
                                        Never matched against website text — ask the venue directly
                                        {need.text?.trim() ? `: “${need.text.trim()}”` : '.'}
                                      </span>
                                    ) : (
                                      <span className="stop-sub">
                                        {view.fetchStatus === 'ok'
                                          ? 'Researched — no published info found'
                                          : 'Not checked — website could not be read'}
                                      </span>
                                    )}
                                    {claim?.sourceUrl && claim.sourceType !== 'staff_reply_logged_by_user' ? (
                                      <a
                                        href={claim.sourceUrl}
                                        target="_blank"
                                        rel="noreferrer noopener"
                                        className="source-link"
                                      >
                                        Source ↗
                                      </a>
                                    ) : null}
                                  </div>
                                </li>
                              );
                            })}
                        </ul>

                        {visibleCaveats.length > 0 ? (
                          <ul className="caveats-list">
                            {visibleCaveats.map((c, ci) => (
                              <li key={ci} className="caveat-item">
                                {c}
                              </li>
                            ))}
                          </ul>
                        ) : null}

                        {onStaffReplyAdd && onStaffReplyRemove ? (
                          <StaffReplyControl
                            stopId={stop.id}
                            stopLabel={stop.label}
                            replies={repliesForStop(staffReplies, stop.id)}
                            onAdd={onStaffReplyAdd}
                            onRemove={onStaffReplyRemove}
                          />
                        ) : null}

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

        {consentGiven ? (
          <details className="activity-drawer" data-testid="agent-activity-drawer">
            <summary>
              <span>Agent activity ({summarizeTraces(Object.values(traces))})</span>
              <span className="stop-sub">See how this research ran</span>
            </summary>
            <AgentTracePanel traces={Object.values(traces)} />
          </details>
        ) : null}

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
            disabled={!canContinue && stopsWithWebsite.length > 0 && consentGiven}
            onClick={onNext}
          >
            {consentGiven && researchStatus === 'loading'
              ? 'Waiting for research…'
              : 'Draft staff emails →'}
          </button>
        </div>
      </div>
    </div>
  );
}
