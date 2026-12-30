import type { EvidenceClaim, StaffReplyLog } from '@accessrelay/contracts';
import { hoursForVisitDay, visitOutsidePublishedHours } from '../../lib/opening-hours.js';
import { needLabel, reasonPlainEnglish, STAFF_REPLY_BADGE } from '../../lib/need-labels.js';
import { listingWarningsForStop } from '../../lib/places-evidence.js';
import { repliesForStop } from '../../lib/staff-replies.js';
import { brandWideCaveat, type StopAssessmentView } from '../../lib/stop-assessment.js';
import {
  makeWebDecisionKey,
  needToWebFallbackKey,
  type WebFallbackDecision,
  type WebFallbackDecisionMap,
} from '../../lib/web-fallback-decisions.js';
import type { PlannerNeed, PlannerStop, StopVisit } from '../../types.js';
import { StaffReplyControl } from './StaffReplyControl.js';
import { SearchEntryPointChip, WebFallbackFindingCard } from './WebFallbackFindingCard.js';
import {
  extractionBadgeLabel,
  ResearchErrorBanner,
  ResearchStatusRow,
  ResearchTimer,
} from './ResearchProgressBanner.js';
import type { StopResult } from './Step4ConsentResearch.js';

function sourceBadge(claim: EvidenceClaim | undefined): string {
  if (!claim) return '';
  if (claim.sourceType === 'staff_reply_logged_by_user') return STAFF_REPLY_BADGE;
  if (claim.sourceType === 'google_places') return 'Google Places listing';
  if (claim.extractionMethod === 'gemini_grounded') return 'Official website · AI grounded';
  if (claim.extractionMethod === 'heuristic_fallback') return 'Official website · Keyword fallback';
  return 'Official website';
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

type Props = {
  stop: PlannerStop;
  index: number;
  visit: StopVisit | undefined;
  result: StopResult | undefined;
  view: StopAssessmentView | undefined;
  needs: PlannerNeed[];
  staffReplies: StaffReplyLog[];
  onRetry: (stop: PlannerStop) => void;
  onStaffReplyAdd?: (reply: StaffReplyLog) => void;
  onStaffReplyRemove?: (replyId: string) => void;
  webFallbackDecisions?: WebFallbackDecisionMap;
  onWebFallbackDecisionChange?: (stopId: string, needKey: string, next: WebFallbackDecision) => void;
};

export function StopAssessmentCard({
  stop,
  index,
  visit,
  result,
  view,
  needs,
  staffReplies,
  onRetry,
  onStaffReplyAdd,
  onStaffReplyRemove,
  webFallbackDecisions = {},
  onWebFallbackDecisionChange,
}: Props) {
  const hours = visit ? hoursForVisitDay(stop.openingHours, visit.date, visit.timeZone) : null;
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
  const visibleCaveats = (view?.assessment.caveats ?? []).filter(
    (c) => !(stop.websiteIsBrandWide && c === brandWideCaveat(stop.label)),
  );

  return (
    <li className="research-stop-item">
      <div className="research-stop-header">
        <span className="stop-number" aria-hidden="true">
          {index + 1}
        </span>
        <div>
          <span className="stop-name">{stop.label}</span>
          {stop.address ? <span className="stop-sub">{stop.address}</span> : null}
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
        <ResearchErrorBanner error={result.error} onRetry={() => onRetry(stop)} />
      ) : !view ? null : (
        <div className="research-success">
          {view.needsRefresh ? (
            <div className="stale-evidence-banner" role="status">
              <p>
                <strong>Research may be out of date.</strong> {view.staleReasons.join(' ')}
              </p>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onRetry(stop)}
              >
                Refresh research for {stop.label}
              </button>
            </div>
          ) : null}
          <ResearchStatusRow
            status={view.assessment.status}
            researchPath={result.researchPath}
            extractionMode={result.extractionMode}
          />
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
                const check = view.assessment.checks.find((c) => c.requirementId === need.id);
                const claim =
                  check && check.claimIndices[0] !== undefined
                    ? view.claims[check.claimIndices[0]]
                    : undefined;
                const status = check?.status ?? 'unknown';
                const isNote = need.kind === 'unassessed';
                const webNeedKey = needToWebFallbackKey(need);
                const hasOfficialQuote = Boolean(claim?.supportingQuote?.trim());
                const webFinding =
                  !hasOfficialQuote && webNeedKey
                    ? result.webFallback?.findings.find((f) => f.needKey === webNeedKey)
                    : undefined;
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
                      <span className={`badge badge--${isNote ? 'unknown' : status}`}>{label}</span>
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
                    {webFinding && webNeedKey ? (
                      <WebFallbackFindingCard
                        needLabel={needLabel(need)}
                        finding={webFinding}
                        decision={
                          webFallbackDecisions[makeWebDecisionKey(stop.id, webNeedKey)] ??
                          'ask_venue'
                        }
                        onDecisionChange={(next) =>
                          onWebFallbackDecisionChange?.(stop.id, webNeedKey, next)
                        }
                      />
                    ) : null}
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

          <SearchEntryPointChip html={result.webFallback?.searchEntryPointHtml} />
        </div>
      )}
    </li>
  );
}

export { extractionBadgeLabel };
