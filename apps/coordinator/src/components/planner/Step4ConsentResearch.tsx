import { useRef, useState } from 'react';
import type { StaffReplyLog, VenueEvidenceRecord, WebFallbackResult } from '@accessrelay/contracts';
import type {
  WebFallbackDecision,
  WebFallbackDecisionMap,
} from '../../lib/web-fallback-decisions.js';
import { mergePlacesClaims } from '../../lib/places-evidence.js';
import { buildEvidenceRecord, type ResearchApiResult } from '../../lib/research-api.js';
import { researchThroughPlanner, type ResearchPath } from '../../lib/planner-runtime.js';
import { summarizeTraces, type AgentExecutionTrace } from '../../lib/agent-trace.js';
import { AgentTracePanel } from '../AgentTracePanel.js';
import {
  researchedForStop,
  type ResearchedFor,
  type StopAssessmentView,
} from '../../lib/stop-assessment.js';
import type { PlannerNeed, PlannerStop, StopVisit } from '../../types.js';
import { ConsentGatePanel } from './ConsentGatePanel.js';
import { StopAssessmentCard } from './StopAssessmentCard.js';

export { extractionBadgeLabel } from './ResearchProgressBanner.js';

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
  webFallbackDecisions?: WebFallbackDecisionMap;
  onWebFallbackDecisionChange?: (stopId: string, needKey: string, next: WebFallbackDecision) => void;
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
      webFallback?: WebFallbackResult | null;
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
  webFallbackDecisions = {},
  onWebFallbackDecisionChange,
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
  const researchFinished = researchStatus === 'done' || researchStatus === 'partial';
  // Skipped only when consent is unnecessary because no stop has a website to contact.
  const researchSkipped = stopsWithWebsite.length === 0;
  const canDraftEmails = researchSkipped || (consentGiven && researchFinished);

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
      webFallback: result.webFallback ?? null,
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

  function denyConsent() {
    setConsentDenied(true);
  }

  function approveConsent() {
    setConsentDenied(false);
    setConsentGiven(true);
    void runResearch();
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
          <ConsentGatePanel
            stopsWithWebsite={stopsWithWebsite}
            stopsWithoutWebsite={stopsWithoutWebsite}
            consentDenied={consentDenied}
            onDeny={denyConsent}
            onApprove={approveConsent}
          />
        ) : null}

        {consentGiven ? (
          <div className="research-results">
            <ol className="research-stop-list" aria-label="Research results">
              {stops.map((stop, idx) => (
                <StopAssessmentCard
                  key={stop.id}
                  stop={stop}
                  index={idx}
                  visit={stopVisits.find((v) => v.stopId === stop.id) ?? stopVisits[idx]}
                  result={researchResults[stop.id]}
                  view={assessments[stop.id]}
                  needs={needs}
                  staffReplies={staffReplies}
                  onRetry={retryStop}
                  onStaffReplyAdd={onStaffReplyAdd}
                  onStaffReplyRemove={onStaffReplyRemove}
                  webFallbackDecisions={webFallbackDecisions}
                  onWebFallbackDecisionChange={onWebFallbackDecisionChange}
                />
              ))}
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
            disabled={!canDraftEmails}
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
