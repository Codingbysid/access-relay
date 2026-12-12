/**
 * DemoApp — the original peer-bridge planner UI.
 * Only rendered when URL contains ?demo=1 (or in DEV with explicit user action).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { evaluate } from '@accessrelay/access-engine';
import type { PublicResearchTask } from '@accessrelay/agent-adapter';
import { EvidenceCard } from './EvidenceCard.js';
import { ProtocolInspector } from './ProtocolInspector.js';
import { RequirementsForm } from './RequirementsForm.js';
import { StatusBadge } from './StatusBadge.js';
import { compareStopEvidence } from '../lib/compare.js';
import { buildStops, MUSEUM_ORIGIN, type CafeBranchId } from '../lib/config.js';
import { buildItineraryExport, downloadJson, downloadTextReport } from '../lib/export.js';
import { fundedChatSmoke, mintFundedSession, type FundedSession } from '../lib/funded.js';
import { loadStopsViaPeerBridge, type PeerLoadHandle } from '../lib/peer-fetch.js';
import { resolveInferenceMode } from '../lib/planner-runtime.js';
import { summarizeTraces, type AgentExecutionTrace } from '../lib/agent-trace.js';
import { AgentTracePanel } from './AgentTracePanel.js';
import {
  buildProfile,
  DEFAULT_REQUIREMENT_DRAFTS,
  todayLocalDate,
  validateRequirementDrafts,
  validateVisitFields,
} from '../lib/profile.js';
import { draftConfirmationQuestions } from '../lib/questions.js';
import type { RequirementDraft, StopComparison, StopEvidence } from '../types.js';

type VisitFields = {
  date: string;
  startTime: string;
  endTime: string;
  timeZone: string;
};

type ConsentPromptState = {
  runId: string;
  task: PublicResearchTask;
  resolve: (allowed: boolean) => void;
};

export function DemoApp() {
  const [drafts, setDrafts] = useState<RequirementDraft[]>(DEFAULT_REQUIREMENT_DRAFTS);
  const [visit, setVisit] = useState<VisitFields>(() => ({
    date: todayLocalDate(),
    startTime: '10:30',
    endTime: '12:00',
    timeZone: 'UTC',
  }));
  const [selectedCafeId, setSelectedCafeId] = useState<CafeBranchId>('cafe-riverside');
  const [evidence, setEvidence] = useState<StopEvidence[]>([]);
  const [previousEvidence, setPreviousEvidence] = useState<StopEvidence[]>([]);
  const [diffDismissed, setDiffDismissed] = useState(false);
  const [lastEvaluatedAt, setLastEvaluatedAt] = useState<string>(() => new Date().toISOString());
  const [events, setEvents] = useState<Array<Record<string, unknown>>>([]);
  const [traces, setTraces] = useState<AgentExecutionTrace[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState(
    'Ready. Requirements stay local until you approve each venue origin.',
  );
  const [consentPrompt, setConsentPrompt] = useState<ConsentPromptState | null>(null);
  const [rememberOrigin, setRememberOrigin] = useState(false);
  const [fundedSession, setFundedSession] = useState<FundedSession | null>(null);
  const [fundedStatus, setFundedStatus] = useState('Funded inference idle.');
  const [protocolOpen, setProtocolOpen] = useState(false);

  const activeLoad = useRef<PeerLoadHandle | null>(null);
  const fundedAbort = useRef<AbortController | null>(null);
  const sessionAllowedOriginsRef = useRef<Set<string>>(new Set());
  const consentDialogRef = useRef<HTMLElement | null>(null);
  const denyButtonRef = useRef<HTMLButtonElement | null>(null);
  const triggerFocusRef = useRef<HTMLElement | null>(null);

  const stops = useMemo(() => buildStops(selectedCafeId), [selectedCafeId]);
  const visitError = useMemo(() => validateVisitFields(visit), [visit]);
  const draftError = useMemo(() => validateRequirementDrafts(drafts), [drafts]);
  const formError = visitError ?? draftError;
  const profile = useMemo(() => buildProfile(drafts, visit), [drafts, visit]);
  const draftedQuestions = useMemo(() => draftConfirmationQuestions(evidence), [evidence]);

  const comparisons = useMemo<StopComparison[]>(() => {
    if (previousEvidence.length === 0 || evidence.length === 0) return [];
    return evidence
      .map((item) => {
        const before = previousEvidence.find((entry) => entry.stopId === item.stopId);
        return before ? compareStopEvidence(before, item) : null;
      })
      .filter((item): item is StopComparison => Boolean(item));
  }, [previousEvidence, evidence]);

  const revisionChanges = useMemo(
    () => comparisons.filter((item) => item.beforeRevision !== item.afterRevision),
    [comparisons],
  );

  // Re-evaluate already-loaded snapshots locally whenever requirements or visit fields change.
  useEffect(() => {
    if (formError) return;
    const evalTime = new Date().toISOString();
    setLastEvaluatedAt(evalTime);
    setEvidence((prev) =>
      prev.length === 0
        ? prev
        : prev.map((item) => ({
            ...item,
            assessments: evaluate(profile, item.snapshot, evalTime),
          })),
    );
    setPreviousEvidence((prev) =>
      prev.length === 0
        ? prev
        : prev.map((item) => ({
            ...item,
            assessments: evaluate(profile, item.snapshot, evalTime),
          })),
    );
  }, [profile, formError]);

  const resolveConsent = useCallback(
    (allowed: boolean) => {
      setConsentPrompt((current) => {
        if (!current) return null;
        if (allowed && rememberOrigin) {
          sessionAllowedOriginsRef.current.add(current.task.destinationOrigin);
        }
        current.resolve(allowed);
        return null;
      });
    },
    [rememberOrigin],
  );

  // Accessible modal dialog: focus safe default ("Deny"), trap Tab, Escape to deny, restore focus on close.
  useEffect(() => {
    if (!consentPrompt) {
      if (!busy && triggerFocusRef.current) {
        const prior = triggerFocusRef.current;
        triggerFocusRef.current = null;
        prior.focus();
      }
      return;
    }

    denyButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        resolveConsent(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = consentDialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [consentPrompt, busy, resolveConsent]);

  function promptConsent(input: { runId: string; task: PublicResearchTask }): Promise<boolean> {
    if (sessionAllowedOriginsRef.current.has(input.task.destinationOrigin)) {
      return Promise.resolve(true);
    }
    if (!triggerFocusRef.current && document.activeElement instanceof HTMLElement) {
      triggerFocusRef.current = document.activeElement;
    }
    return new Promise((resolve) => {
      setRememberOrigin(false);
      setConsentPrompt({ runId: input.runId, task: input.task, resolve });
    });
  }

  async function loadStops(mode: 'initial' | 'refresh') {
    if (formError) {
      setError(formError);
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      triggerFocusRef.current = document.activeElement;
    }
    activeLoad.current?.cancel();
    setBusy(true);
    setError(null);
    setDiffDismissed(false);
    setEvents([]);
    setTraces([]);
    setStatusMessage(mode === 'refresh' ? 'Refreshing via peer bridges…' : 'Loading via peer bridges…');
    const evaluationTime = new Date().toISOString();
    setLastEvaluatedAt(evaluationTime);

    // Funded inference or BYOK drives the published agent graph; otherwise the run is
    // labelled "Deterministic direct bridge (fallback)" in events and the trace.
    const inference = await resolveInferenceMode();

    const handle = loadStopsViaPeerBridge({
      inference,
      onTrace: (trace) => setTraces((prev) => [...prev, trace]),
      stops: stops.map((stop) => ({
        stopId: stop.stopId,
        label: stop.label,
        venueId: stop.venueId,
        destinationOrigin: stop.destinationOrigin,
        networkName: stop.networkName,
      })),
      visitDate: visit.date,
      profile,
      evaluationTime,
      promptConsent,
      onEvent: (event) => {
        if (activeLoad.current && activeLoad.current.runId !== handle.runId) return;
        setEvents((prev) => [...prev, event]);
      },
    });
    activeLoad.current = handle;

    try {
      const next = await handle.done;
      if (activeLoad.current?.runId !== handle.runId) return;

      if (mode === 'refresh' && evidence.length) {
        const diffs = next
          .map((item) => {
            const before = evidence.find((entry) => entry.stopId === item.stopId);
            return before ? compareStopEvidence(before, item) : null;
          })
          .filter((item): item is StopComparison => Boolean(item));
        setPreviousEvidence(evidence);
        const changed = diffs.filter((item) => item.afterRevision !== item.beforeRevision);
        setStatusMessage(
          changed.length
            ? `Refresh complete. ${changed
                .map((item) => `${item.venueId} r${item.beforeRevision}→r${item.afterRevision}`)
                .join('; ')}.`
            : next.length
              ? 'Refresh complete. No published revision change detected.'
              : 'Refresh finished with no approved origins.',
        );
      } else {
        setPreviousEvidence([]);
        setStatusMessage(
          next.length
            ? `Loaded structured snapshots for ${next.length} approved stop(s). Comparison is local-only.`
            : 'No origins approved. Zero peer contact.',
        );
      }
      setEvidence(next);
    } catch (err) {
      if (activeLoad.current?.runId !== handle.runId) return;
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('cancelled') || (err instanceof DOMException && err.name === 'AbortError')) {
        setStatusMessage('Run cancelled. Late peer callbacks ignored.');
        setError(null);
      } else {
        setError(message);
        setStatusMessage('Load failed. Prior evidence left unchanged.');
      }
    } finally {
      if (activeLoad.current?.runId === handle.runId) {
        activeLoad.current = null;
        setConsentPrompt(null);
        setBusy(false);
      }
    }
  }

  function handleCafeChange(nextCafeId: CafeBranchId) {
    setSelectedCafeId(nextCafeId);
    const hasStaleCafe = evidence.some(
      (item) => item.stopId === 'stop-cafe' && item.venueId !== nextCafeId,
    );
    if (hasStaleCafe) {
      setEvidence((prev) =>
        prev.filter((item) => !(item.stopId === 'stop-cafe' && item.venueId !== nextCafeId)),
      );
      setPreviousEvidence((prev) =>
        prev.filter((item) => !(item.stopId === 'stop-cafe' && item.venueId !== nextCafeId)),
      );
      setStatusMessage(
        `Switched café branch to ${nextCafeId}. Click Refresh venue info or Plan outing to load this branch.`,
      );
    }
  }

  function cancelActiveRun() {
    activeLoad.current?.cancel();
    fundedAbort.current?.abort();
    resolveConsent(false);
    setBusy(false);
    setStatusMessage('Cancellation requested.');
  }

  async function runFundedSmoke() {
    fundedAbort.current?.abort();
    const abort = new AbortController();
    fundedAbort.current = abort;
    setFundedStatus('Minting funded session…');
    try {
      const session = fundedSession ?? (await mintFundedSession(abort.signal));
      setFundedSession(session);
      if (!session.aiEnabled) {
        setFundedStatus('Session minted, but AI_ENABLED=false — deterministic explorer still works.');
        return;
      }
      setFundedStatus('Streaming via server inference gateway…');
      const result = await fundedChatSmoke({
        session,
        runId: `funded-smoke-${Date.now().toString(36)}`,
        signal: abort.signal,
      });
      if (result.status >= 200 && result.status < 300 && result.streamed) {
        setFundedStatus(`Funded gateway OK (${result.status}). Stream received.`);
      } else {
        setFundedStatus(`Funded gateway response ${result.status}: ${result.body.slice(0, 240)}`);
      }
    } catch (err) {
      if (abort.signal.aborted) {
        setFundedStatus('Funded smoke cancelled.');
        return;
      }
      setFundedStatus(err instanceof Error ? err.message : String(err));
    }
  }

  function exportItinerary(kind: 'json' | 'report') {
    const exportedAt = new Date().toISOString();
    const payload = buildItineraryExport({
      exportedAt,
      evaluationTime: lastEvaluatedAt,
      profile,
      evidence,
      draftedQuestions,
      revisionChanges: comparisons,
    });
    if (kind === 'json') downloadJson(`accessrelay-itinerary-${visit.date}.json`, payload);
    else downloadTextReport(`accessrelay-itinerary-${visit.date}.txt`, payload);
  }

  return (
    <div>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="top-bar">
        <div className="top-bar__inner">
          <div className="top-bar__brand">
            <span className="brand-mark" aria-hidden="true">
              AR
            </span>
            <div>
              <span className="brand-title">AccessRelay</span>
              <span className="brand-tagline">
                Plan with access facts published by the venues themselves.
              </span>
            </div>
          </div>

          <nav className="top-bar__nav" aria-label="Workspace navigation">
            <a className="nav-tab nav-tab--active" href="#main-content">
              Plan outing
            </a>
            <a
              className="nav-tab"
              href={`${MUSEUM_ORIGIN}/staff/`}
              target="_blank"
              rel="noreferrer"
            >
              Venue staff
            </a>
          </nav>

          <div className="privacy-pill">
            <span aria-hidden="true">🔒</span>
            <span>
              <strong>Private by design</strong> · Requirements stay in your browser
            </span>
          </div>
        </div>
      </header>

      <div className="action-bar">
        <div className="action-bar__inner">
          <p className="status-indicator" role="status" aria-live="polite">
            <span className={`status-dot${busy ? ' status-dot--busy' : ''}`} aria-hidden="true" />
            <span>{statusMessage}</span>
          </p>

          <div className="action-bar__buttons">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || evidence.length === 0 || Boolean(formError)}
              onClick={() => void loadStops('refresh')}
            >
              Refresh venue info
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={evidence.length === 0}
              onClick={() => exportItinerary('json')}
            >
              Export JSON
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={evidence.length === 0}
              onClick={() => exportItinerary('report')}
            >
              Export TXT
            </button>
            {busy ? (
              <button type="button" className="btn-secondary" onClick={cancelActiveRun}>
                Cancel run
              </button>
            ) : null}
            <button
              type="button"
              className="btn-primary"
              disabled={busy || Boolean(formError)}
              onClick={() => void loadStops('initial')}
            >
              Plan outing →
            </button>
          </div>
        </div>
      </div>

      {consentPrompt ? (
        <div className="modal-backdrop">
          <section
            ref={consentDialogRef}
            className="consent"
            aria-labelledby="consent-heading"
            role="dialog"
            aria-modal="true"
          >
            <h2 id="consent-heading">Contact another origin?</h2>
            <p className="sidebar-lede">
              Only the public venue ID and visit date below are sent. Your wheelchair measurements and
              toilet needs stay in this browser tab.
            </p>
            <span className="consent-origin">{consentPrompt.task.destinationOrigin}</span>
            <pre>{JSON.stringify(consentPrompt.task, null, 2)}</pre>
            <label className="consent-checkbox">
              <input
                type="checkbox"
                checked={rememberOrigin}
                onChange={(event) => setRememberOrigin(event.target.checked)}
              />
              <span>Allow this origin for this session (in-memory only; cleared on tab close)</span>
            </label>
            <div className="consent-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={cancelActiveRun}
              >
                Cancel entire run
              </button>
              <button
                ref={denyButtonRef}
                type="button"
                className="btn-secondary"
                onClick={() => resolveConsent(false)}
              >
                Deny this origin
              </button>
              <button type="button" className="btn-primary" onClick={() => resolveConsent(true)}>
                Approve contact
              </button>
            </div>
          </section>
        </div>
      ) : null}

      <main id="main-content" tabIndex={-1} className="workspace">
        <div className="planner-layout">
          <aside className="sidebar" aria-label="Access requirements">
            <RequirementsForm
              drafts={drafts}
              visit={visit}
              visitError={visitError}
              draftError={draftError}
              selectedCafeId={selectedCafeId}
              busy={busy}
              onCafeChange={handleCafeChange}
              onDraftsChange={setDrafts}
              onVisitChange={setVisit}
            />
          </aside>

          <section aria-labelledby="itinerary-heading">
            <div className="itinerary-header">
              <div>
                <p className="eyebrow tabular-nums">
                  {visit.date} · {visit.startTime}–{visit.endTime} · {visit.timeZone}
                </p>
                <h1 id="itinerary-heading" className="itinerary-title">
                  Your two-stop itinerary
                </h1>
                <p className="itinerary-meta">
                  Compare venue-published facts against your requirements with clear provenance.
                </p>
              </div>
              <div className="legend-row" aria-label="Status legend">
                <StatusBadge status="meets" />
                <StatusBadge status="conflicts" />
                <StatusBadge status="unknown" />
              </div>
            </div>

            <div className="itinerary-scene" aria-hidden="true">
              <img src="/media/demo-entrance.jpg" alt="" loading="lazy" />
              <img src="/media/stop-museum.jpg" alt="" loading="lazy" />
              <img src="/media/stop-cafe.jpg" alt="" loading="lazy" />
              <img src="/media/demo-sign.jpg" alt="" loading="lazy" />
            </div>

            <p className="travel-notice" role="note">
              <span aria-hidden="true">ℹ</span>
              <span>
                <strong>Travel between venues is not checked.</strong> Check pavements, crossings,
                distance, and transport separately.
              </span>
            </p>

            {error ? (
              <p className="inline-error" role="alert" style={{ marginBottom: '1rem' }}>
                {error}
              </p>
            ) : null}

            {!diffDismissed && revisionChanges.length > 0 ? (
              <div className="diff-banner" role="status">
                <div>
                  <p className="diff-banner__eyebrow">Venue update found</p>
                  {revisionChanges.map((diff) => (
                    <p key={diff.stopId}>
                      <strong>{diff.venueId}</strong> updated from Revision {diff.beforeRevision} →
                      Revision {diff.afterRevision}.
                      {diff.changedFactIds.length
                        ? ` Changed facts: ${diff.changedFactIds.join(', ')}.`
                        : ''}
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  aria-label="Dismiss venue update notice"
                  onClick={() => setDiffDismissed(true)}
                >
                  ✕
                </button>
              </div>
            ) : null}

            <ol className="itinerary">
              {stops.map((stop, index) => {
                const loaded = evidence.find(
                  (item) => item.stopId === stop.stopId && item.venueId === stop.venueId,
                );
                const stopQuestions = draftedQuestions.filter(
                  (q) => q.stopId === stop.stopId && q.venueId === stop.venueId,
                );
                return (
                  <li key={stop.stopId} className="itinerary-item">
                    {loaded ? (
                      <EvidenceCard
                        stopNumber={index + 1}
                        eyebrow={index === 0 ? 'Stop 1 · Culture' : 'Stop 2 · Café'}
                        originLabel={stop.destinationOrigin}
                        evidence={loaded}
                        comparison={comparisons.find(
                          (entry) => entry.stopId === stop.stopId && entry.venueId === stop.venueId,
                        )}
                        questions={stopQuestions}
                        mediaSrc={
                          stop.stopId === 'stop-museum'
                            ? '/media/stop-museum.jpg'
                            : '/media/stop-cafe.jpg'
                        }
                        mediaAlt=""
                      />
                    ) : (
                      <div className="stop-placeholder-card">
                        <div className="stop-media" aria-hidden="true">
                          <img
                            className="stop-media__img"
                            src={
                              stop.stopId === 'stop-museum'
                                ? '/media/stop-museum.jpg'
                                : '/media/stop-cafe.jpg'
                            }
                            alt=""
                            loading="lazy"
                          />
                        </div>
                        <div className="evidence-toggle">
                          <div className="stop-title-group">
                            <span className="stop-number stop-number--muted" aria-hidden="true">
                              {index + 1}
                            </span>
                            <div>
                              <span className="stop-eyebrow">
                                {index === 0 ? 'Stop 1 · Culture' : 'Stop 2 · Café'}
                              </span>
                              <span className="stop-name">{stop.label}</span>
                              <span className="stop-sub">
                                {stop.venueId} · {stop.destinationOrigin}
                              </span>
                              <span className="stop-sub">
                                Click Refresh venue info or Plan outing to load this branch.
                              </span>
                            </div>
                          </div>
                          <span className="rev-pill">Not loaded yet</span>
                        </div>
                      </div>
                    )}

                    {index === 0 ? (
                      <div className="stop-connector" aria-hidden="true">
                        <span className="connector-pill">Travel not checked</span>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>

            <div className="secondary-stack">
              <section className="card gateway-card" aria-labelledby="funded-heading">
                <div>
                  <h2 id="funded-heading">Funded inference gateway</h2>
                  <p>
                    {fundedStatus}
                    {fundedSession ? ` · session ${fundedSession.sessionId.slice(0, 8)}…` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void runFundedSmoke()}
                >
                  Live funded-gateway check
                </button>
              </section>

              <details className="activity-drawer">
                <summary>
                  <span>
                    Agent activity ({events.length} sanitized events · {summarizeTraces(traces)})
                  </span>
                  <span className="stop-sub">See how this plan was checked</span>
                </summary>
                <AgentTracePanel traces={traces} />
                <pre id="trace-log">
                  {events.length ? JSON.stringify(events, null, 2) : 'No run yet.'}
                </pre>
              </details>
            </div>

            <div className="privacy-footer-row">
              <p className="privacy-footer">
                Checks happen locally in your browser. Your needs are never sent to venues.
              </p>
              <button
                type="button"
                className="btn-ghost btn-sm protocol-trigger"
                onClick={() => setProtocolOpen(true)}
              >
                Protocol Inspector
              </button>
            </div>
          </section>
        </div>
      </main>

      <ProtocolInspector
        open={protocolOpen}
        onClose={() => setProtocolOpen(false)}
        evidence={evidence}
        traces={traces}
      />
    </div>
  );
}
