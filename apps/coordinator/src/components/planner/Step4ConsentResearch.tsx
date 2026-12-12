import { useEffect, useRef, useState } from 'react';
import { evaluateEvidence, type EvidenceAssessment, type EvidenceCheck } from '@accessrelay/access-engine';
import type { EvidenceClaim, VenueEvidenceRecord } from '@accessrelay/contracts';
import { hoursForVisitDay, visitOutsidePublishedHours } from '../../lib/opening-hours.js';
import { mergePlacesClaims } from '../../lib/places-evidence.js';
import { buildEvidenceRecord, type ResearchApiResult } from '../../lib/research-api.js';
import { researchThroughPlanner, type ResearchPath } from '../../lib/planner-runtime.js';
import { buildProfile } from '../../lib/profile.js';
import type { PlannerNeed, PlannerStop, RequirementDraft, StopVisit } from '../../types.js';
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
  | { status: 'loading'; startedAt: string }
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
      emailDomainMatchesWebsite: boolean | null;
    }
  | { status: 'error'; error: string };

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

function needLabel(need: PlannerNeed): string {
  switch (need.kind) {
    case 'step_free':
      return 'Step-free access';
    case 'min_clear_width_cm':
      return need.value ? `Doorway ${need.value} cm` : 'Doorway width';
    case 'toilet':
      return need.feature === 'grab_rails' ? 'Toilet grab rails' : 'Accessible toilet';
    case 'lift':
      return 'Lift access';
    case 'parking':
      return 'Accessible parking';
    case 'ramp':
      return 'Ramp access';
    case 'unassessed':
      return 'Other access needs';
    default:
      return 'Need';
  }
}

function reasonPlainEnglish(check: EvidenceCheck | undefined, need: PlannerNeed): string {
  if (!check) return 'Not assessed.';
  switch (check.reasonCode) {
    case 'SUPPORTED':
      return 'Published information supports this requirement.';
    case 'LISTING_FLAG_ONLY':
      return 'Google Places listing is a broad flag only — not a measured confirmation.';
    case 'LISTING_REPORTS_UNAVAILABLE':
      return 'Google Places listing reports this is not wheelchair accessible — verify before visiting.';
    case 'MISSING_EVIDENCE':
      return 'Researched — no published information found for this requirement.';
    case 'CONFLICTING_FACTS':
      return 'Published sources disagree; confirmation is needed.';
    case 'WIDTH_BELOW_REQUIREMENT':
      return `Published clear width is below the ${need.value ?? ''} cm you asked for.`;
    case 'STEP_PRESENT':
      return 'Published information indicates a step or that the entrance is not step-free.';
    case 'FACILITY_UNAVAILABLE':
      return 'Published information indicates this facility is not available.';
    case 'UNSUPPORTED_REQUIREMENT':
      return 'This note is kept for your checklist and is not automatically assessed.';
    default:
      return 'Needs confirmation.';
  }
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
  return claim.sourceType === 'google_places' ? 'Google Places listing' : 'Official website';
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
    const stopVisit = stopVisits[stops.indexOf(stop)];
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
    if (!response.ok) return { status: 'error', error: response.error };

    const result: ResearchApiResult = response.result;
    const record = mergePlacesClaims(buildEvidenceRecord(stop, result), stop);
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
        caveats: ['No visit window available for evaluation.'],
      };
    }

    return {
      status: 'success',
      record,
      assessment,
      contactEmail: result.contactEmail,
      contactPageUrl: result.contactPageUrl,
      warnings: result.warnings,
      extractionMode: result.extractionMode,
      retrievedAt: result.pagesFetched[0]?.retrievedAt ?? new Date().toISOString(),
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
                const visit = stopVisits[idx];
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
                const listingFalse = stop.accessibilityOptions?.wheelchairAccessibleEntrance === false;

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

                    {listingFalse ? (
                      <p className="listing-warning" role="alert">
                        Google Places listing reports entrance is not wheelchair accessible — verify
                        before visiting.
                      </p>
                    ) : null}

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

                        <ul className="need-breakdown" aria-label={`Per-need findings for ${stop.label}`}>
                          {needs
                            .filter((n) => n.level !== 'unknown')
                            .map((need) => {
                              const check = result.assessment.checks.find(
                                (c) => c.requirementId === need.id,
                              );
                              const claim =
                                check && check.claimIndices[0] !== undefined
                                  ? result.record.claims[check.claimIndices[0]]
                                  : undefined;
                              const status = check?.status ?? 'unknown';
                              const label =
                                status === 'meets'
                                  ? 'Meets'
                                  : status === 'conflicts'
                                    ? 'Conflicts'
                                    : 'Needs confirmation';
                              return (
                                <li key={need.id} className={`need-breakdown__row need-breakdown__row--${status}`}>
                                  <div className="need-breakdown__head">
                                    <span className="need-breakdown__name">{needLabel(need)}</span>
                                    <span className={`badge badge--${status}`}>
                                      {label}
                                    </span>
                                  </div>
                                  <p className="need-breakdown__reason">
                                    {reasonPlainEnglish(check, need)}
                                  </p>
                                  {claim?.supportingQuote ? (
                                    <q className="claim-quote">{claim.supportingQuote}</q>
                                  ) : null}
                                  <div className="claim-meta">
                                    {claim ? (
                                      <span className="source-type-badge source-type-badge--sm">
                                        {sourceBadge(claim)}
                                      </span>
                                    ) : (
                                      <span className="stop-sub">Researched — no published info found</span>
                                    )}
                                    {claim?.sourceUrl ? (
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

                        {result.assessment.caveats.length > 0 ? (
                          <ul className="caveats-list">
                            {result.assessment.caveats.map((c, ci) => (
                              <li key={ci} className="caveat-item">
                                {c}
                              </li>
                            ))}
                          </ul>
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
