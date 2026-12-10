import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { evaluate } from '@accessrelay/access-engine';
import type { PublicResearchTask } from '@accessrelay/agent-adapter';
import { RequirementsForm } from './components/RequirementsForm.js';
import { EvidenceCard } from './components/EvidenceCard.js';
import { compareStopEvidence } from './lib/compare.js';
import {
  buildStops,
  CAFE_BRANCH_OPTIONS,
  MUSEUM_ORIGIN,
  type CafeBranchId,
} from './lib/config.js';
import { buildItineraryExport, downloadJson, downloadTextReport } from './lib/export.js';
import { fundedChatSmoke, mintFundedSession, type FundedSession } from './lib/funded.js';
import { loadStopsViaPeerBridge, type PeerLoadHandle } from './lib/peer-fetch.js';
import {
  buildProfile,
  DEFAULT_REQUIREMENT_DRAFTS,
  todayLocalDate,
  validateVisitFields,
} from './lib/profile.js';
import { draftConfirmationQuestions } from './lib/questions.js';
import type { RequirementDraft, StopComparison, StopEvidence } from './types.js';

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

export function App() {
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
  const [lastEvaluatedAt, setLastEvaluatedAt] = useState<string>(() => new Date().toISOString());
  const [events, setEvents] = useState<Array<Record<string, unknown>>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState(
    'Idle. Load venue information through consent-gated peer bridges.',
  );
  const [consentPrompt, setConsentPrompt] = useState<ConsentPromptState | null>(null);
  const [rememberOrigin, setRememberOrigin] = useState(false);
  const [fundedSession, setFundedSession] = useState<FundedSession | null>(null);
  const [fundedStatus, setFundedStatus] = useState('Funded inference idle.');

  const activeLoad = useRef<PeerLoadHandle | null>(null);
  const fundedAbort = useRef<AbortController | null>(null);
  const sessionAllowedOriginsRef = useRef<Set<string>>(new Set());
  const consentDialogRef = useRef<HTMLElement | null>(null);
  const denyButtonRef = useRef<HTMLButtonElement | null>(null);
  const triggerFocusRef = useRef<HTMLElement | null>(null);

  const stops = useMemo(() => buildStops(selectedCafeId), [selectedCafeId]);
  const visitError = useMemo(() => validateVisitFields(visit), [visit]);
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

  // Re-evaluate already-loaded snapshots locally whenever requirements or visit fields change.
  useEffect(() => {
    if (visitError) return;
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
  }, [profile, visitError]);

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
    if (visitError) {
      setError(visitError);
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      triggerFocusRef.current = document.activeElement;
    }
    activeLoad.current?.cancel();
    setBusy(true);
    setError(null);
    setEvents([]);
    setStatusMessage(mode === 'refresh' ? 'Refreshing via peer bridges…' : 'Loading via peer bridges…');
    const evaluationTime = new Date().toISOString();
    setLastEvaluatedAt(evaluationTime);

    const handle = loadStopsViaPeerBridge({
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
    <div className="page">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="hero">
        <p className="eyebrow">Demonstration planner</p>
        <h1>AccessRelay</h1>
        <p className="lede">
          Requirements stay private. Venue facts load only after exact-origin consent through the
          peer action bridge.
        </p>
      </header>

      {consentPrompt ? (
        <div className="modal-backdrop">
          <section
            ref={consentDialogRef}
            className="panel consent"
            aria-labelledby="consent-heading"
            role="dialog"
            aria-modal="true"
          >
            <h2 id="consent-heading">Contact another origin?</h2>
            <p>
              Exact origin: <strong>{consentPrompt.task.destinationOrigin}</strong>
            </p>
            <pre>{JSON.stringify(consentPrompt.task, null, 2)}</pre>
            <label className="req-enable">
              <input
                type="checkbox"
                checked={rememberOrigin}
                onChange={(event) => setRememberOrigin(event.target.checked)}
              />
              <span>Allow this origin for this session (in-memory only; cleared on tab close)</span>
            </label>
            <div className="actions">
              <button
                ref={denyButtonRef}
                type="button"
                className="secondary-button"
                onClick={() => resolveConsent(false)}
              >
                Deny
              </button>
              <button type="button" onClick={() => resolveConsent(true)}>
                Allow
              </button>
            </div>
          </section>
        </div>
      ) : null}

      <main id="main-content" tabIndex={-1}>
        <p className="travel-notice" role="note">
          Travel between venues is not checked.
        </p>

        <RequirementsForm
          drafts={drafts}
          visit={visit}
          visitError={visitError}
          onDraftsChange={setDrafts}
          onVisitChange={setVisit}
        />

        <section className="panel" aria-labelledby="itinerary-heading">
          <h2 id="itinerary-heading">Two-stop itinerary</h2>
          <label className="branch-select">
            Café branch
            <select
              value={selectedCafeId}
              disabled={busy}
              onChange={(event) => setSelectedCafeId(event.target.value as CafeBranchId)}
            >
              {CAFE_BRANCH_OPTIONS.map((branch) => (
                <option key={branch.venueId} value={branch.venueId}>
                  {branch.label} ({branch.venueId})
                </option>
              ))}
            </select>
          </label>
          <ol className="itinerary">
            {stops.map((stop, index) => {
              const loaded = evidence.find((item) => item.stopId === stop.stopId);
              return (
                <li key={stop.stopId}>
                  <strong>
                    Stop {index + 1}: {stop.label}
                  </strong>
                  <span className="muted">
                    {' '}
                    ({stop.venueId} · {stop.destinationOrigin}
                    {loaded ? ` · revision ${loaded.snapshot.revision}` : ''})
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="actions">
            <button
              type="button"
              disabled={busy || Boolean(visitError)}
              onClick={() => void loadStops('initial')}
            >
              Load venue information
            </button>
            <button
              type="button"
              disabled={busy || evidence.length === 0 || Boolean(visitError)}
              onClick={() => void loadStops('refresh')}
            >
              Refresh venue information
            </button>
            <button type="button" disabled={!busy} onClick={cancelActiveRun}>
              Cancel run
            </button>
            <a className="text-link" href={`${MUSEUM_ORIGIN}/staff/`} target="_blank" rel="noreferrer">
              Open museum staff editor
            </a>
          </div>
          <p className="status" role="status" aria-live="polite">
            {statusMessage}
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </section>

        <section className="panel" aria-labelledby="funded-heading">
          <h2 id="funded-heading">Funded inference gateway</h2>
          <p className="lede">
            Mints a short-lived session for this origin and streams through the server inference
            gateway. Deterministic venue checks keep working if AI is disabled.
          </p>
          <div className="actions">
            <button type="button" onClick={() => void runFundedSmoke()}>
              Live funded-gateway check
            </button>
          </div>
          <p className="status" role="status" aria-live="polite">
            {fundedStatus}
            {fundedSession ? ` · session ${fundedSession.sessionId.slice(0, 8)}…` : ''}
          </p>
        </section>

        <section className="panel" aria-labelledby="evidence-heading">
          <h2 id="evidence-heading">Evidence</h2>
          {evidence.length === 0 ? (
            <p className="lede">No snapshots loaded yet.</p>
          ) : (
            <div className="evidence-stack">
              {evidence.map((item) => (
                <EvidenceCard
                  key={item.stopId}
                  evidence={item}
                  comparison={comparisons.find((entry) => entry.stopId === item.stopId)}
                />
              ))}
            </div>
          )}
          {previousEvidence.length > 0 ? (
            <p className="muted">
              Previous revisions kept for comparison:{' '}
              {previousEvidence.map((item) => `${item.venueId} r${item.snapshot.revision}`).join(', ')}.
            </p>
          ) : null}
        </section>

        <section className="panel" aria-labelledby="questions-heading">
          <h2 id="questions-heading">Draft confirmation questions</h2>
          <p className="lede">
            These stay local drafts for unknowns. AccessRelay does not send them to venues or models
            automatically.
          </p>
          {draftedQuestions.length === 0 ? (
            <p className="muted">No unknown checks right now.</p>
          ) : (
            <ul className="questions">
              {draftedQuestions.map((item) => (
                <li key={item.id}>
                  <span className="status status-unknown">draft</span> {item.question}
                  <div className="muted">
                    {item.venueId} · revision {item.revision} · {item.visitOptionId} · facts{' '}
                    {item.factIds.join(', ') || 'none'}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="trace-heading">
          <h2 id="trace-heading">Sanitized run events</h2>
          <pre id="trace-log">{events.length ? JSON.stringify(events, null, 2) : 'No run yet.'}</pre>
        </section>

        <section className="panel" aria-labelledby="export-heading">
          <h2 id="export-heading">Local export</h2>
          <p className="lede">
            Download evidence, revisions, warnings, and timestamps. Requirement free-text and credentials
            are redacted.
          </p>
          <div className="actions">
            <button type="button" disabled={evidence.length === 0} onClick={() => exportItinerary('json')}>
              Export JSON
            </button>
            <button type="button" disabled={evidence.length === 0} onClick={() => exportItinerary('report')}>
              Export text report
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
