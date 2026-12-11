import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { evaluate } from '@accessrelay/access-engine';
import type { AccessSnapshot, Assessment, RequirementProfile } from '@accessrelay/contracts';
import { ActionBridgeClient } from '../lib/action-bridge.js';
import { CAFES_ORIGIN, MUSEUM_ORIGIN } from '../lib/config.js';
import type { StopEvidence } from '../types.js';

type TabId = 'artifacts' | 'simulate';

type OriginArtifacts = {
  id: string;
  label: string;
  origin: string;
  manifest: string;
  network: string;
  bridge: string;
};

const SAMPLE_EXTERNAL_PROFILE: RequirementProfile = {
  schemaVersion: '1.0',
  requirements: [
    { id: 'ext-step', kind: 'step_free', required: true },
    { id: 'ext-width', kind: 'min_clear_width_cm', value: 85, required: true },
    { id: 'ext-toilet', kind: 'toilet_feature', feature: 'present', required: true },
  ],
  visit: {
    startsAt: '2026-12-10T10:30:00.000Z',
    endsAt: '2026-12-10T12:00:00.000Z',
    timeZone: 'UTC',
  },
};

type Props = {
  open: boolean;
  onClose: () => void;
  evidence: StopEvidence[];
};

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function coordinatorOrigin(): string {
  if (typeof window === 'undefined') return 'https://coordinator-peach.vercel.app';
  return window.location.origin;
}

export function ProtocolInspector({ open, onClose, evidence }: Props) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const [tab, setTab] = useState<TabId>('artifacts');
  const [hashes, setHashes] = useState<Record<string, string>>({});
  const [assessments, setAssessments] = useState<Assessment[] | null>(null);
  const [bridgeAssessments, setBridgeAssessments] = useState<Assessment[] | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);

  const origins = useMemo<OriginArtifacts[]>(
    () => [
      {
        id: 'coordinator',
        label: 'Coordinator (this origin)',
        origin: coordinatorOrigin(),
        manifest: '/agent-manifest.json',
        network: '/accessrelay_planner.network.json',
        bridge: '/bridge/action-bridge.html',
      },
      {
        id: 'museum',
        label: 'Museum publisher',
        origin: MUSEUM_ORIGIN,
        manifest: '/agent-manifest.json',
        network: '/museum_access.network.json',
        bridge: '/bridge/action-bridge.html',
      },
      {
        id: 'cafes',
        label: 'Café publisher',
        origin: CAFES_ORIGIN,
        manifest: '/agent-manifest.json',
        network: '/cafe_access.network.json',
        bridge: '/bridge/action-bridge.html',
      },
    ],
    [],
  );

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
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
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || evidence.length === 0) {
      setHashes({});
      return;
    }
    let cancelled = false;
    void (async () => {
      const next: Record<string, string> = {};
      for (const item of evidence) {
        const canonical = JSON.stringify(item.snapshot);
        next[item.stopId] = await sha256Hex(canonical);
      }
      if (!cancelled) setHashes(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, evidence]);

  function runExternalAgentSimulation() {
    setSimError(null);
    setAssessments(null);
    const museum = evidence.find((item) => item.venueId === 'museum-demo') ?? evidence[0];
    if (!museum) {
      setSimError('Load venue evidence first (Plan outing), then re-run the simulator.');
      return;
    }
    // Local in-process path for quick review — not proof of bridge wiring.
    const snapshot = museum.snapshot as AccessSnapshot;
    const result = evaluate(SAMPLE_EXTERNAL_PROFILE, snapshot, SAMPLE_EXTERNAL_PROFILE.visit.startsAt);
    setAssessments(result);
  }

  async function runLiveBridgeEvaluate() {
    setBridgeError(null);
    setBridgeAssessments(null);
    const museum = evidence.find((item) => item.venueId === 'museum-demo') ?? evidence[0];
    if (!museum) {
      setBridgeError('Load venue evidence first (Plan outing), then re-run the live bridge call.');
      return;
    }
    setBridgeBusy(true);
    const bridgeUrl = `${coordinatorOrigin()}/bridge/action-bridge.html`;
    const client = new ActionBridgeClient(bridgeUrl, 'AccessRelay Coordinator');
    try {
      await client.connect();
      const raw = (await client.request('execute', {
        name: 'evaluate_public_case',
        args: {
          profileJson: JSON.stringify(SAMPLE_EXTERNAL_PROFILE),
          snapshotJson: JSON.stringify(museum.snapshot),
          evaluationTime: SAMPLE_EXTERNAL_PROFILE.visit.startsAt,
        },
        requestId: `inspector-bridge-${Date.now().toString(36)}`,
      })) as { assessments?: Assessment[] };
      if (!raw?.assessments || !Array.isArray(raw.assessments)) {
        throw new Error('Bridge evaluate_public_case returned no assessments array.');
      }
      setBridgeAssessments(raw.assessments);
    } catch (error) {
      setBridgeError(error instanceof Error ? error.message : String(error));
    } finally {
      client.dispose();
      setBridgeBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div className="modal-backdrop inspector-backdrop">
      <aside
        ref={dialogRef}
        className="protocol-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="protocol-drawer__head">
          <div>
            <p className="eyebrow">Open Agentic Web</p>
            <h2 id={titleId}>Protocol Inspector</h2>
            <p className="sidebar-lede">
              Live manifests, peer bridges, captured snapshots, and a stateless{' '}
              <code>evaluate_public_case</code> simulator for technical reviewers.
            </p>
          </div>
          <button ref={closeRef} type="button" className="btn-ghost" onClick={onClose}>
            Close
          </button>
        </header>

        <div className="protocol-tabs" role="tablist" aria-label="Protocol inspector tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'artifacts'}
            className={tab === 'artifacts' ? 'protocol-tab protocol-tab--active' : 'protocol-tab'}
            onClick={() => setTab('artifacts')}
          >
            Live artifacts &amp; provenance
          </button>
          <button
            type="button"
            role="tab"
            id="protocol-tab-simulate"
            aria-controls="protocol-panel-simulate"
            aria-selected={tab === 'simulate'}
            className={tab === 'simulate' ? 'protocol-tab protocol-tab--active' : 'protocol-tab'}
            onClick={() => setTab('simulate')}
          >
            Simulate evaluate_public_case
          </button>
        </div>

        {tab === 'artifacts' ? (
          <div className="protocol-panel" role="tabpanel" id="protocol-panel-artifacts">
            <section className="protocol-section">
              <h3>Origins &amp; artifacts</h3>
              <ul className="protocol-origin-list">
                {origins.map((entry) => (
                  <li key={entry.id} className="protocol-origin-card">
                    <strong>{entry.label}</strong>
                    <code>{entry.origin}</code>
                    <div className="protocol-links">
                      <a href={`${entry.origin}${entry.manifest}`} target="_blank" rel="noreferrer">
                        agent-manifest.json
                      </a>
                      <a href={`${entry.origin}${entry.network}`} target="_blank" rel="noreferrer">
                        network.json
                      </a>
                      <a href={`${entry.origin}${entry.bridge}`} target="_blank" rel="noreferrer">
                        action-bridge.html
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="protocol-section">
              <h3>Captured AccessSnapshot provenance</h3>
              {evidence.length === 0 ? (
                <p className="sidebar-lede">
                  No snapshots loaded yet. Run <strong>Plan outing</strong> with consent to capture
                  structured peer evidence.
                </p>
              ) : (
                evidence.map((item) => (
                  <article key={item.stopId} className="protocol-snapshot-card">
                    <header>
                      <strong>
                        {item.label} · {item.venueId}
                      </strong>
                      <span className="rev-pill tabular-nums">Rev {item.snapshot.revision}</span>
                    </header>
                    <p className="meta-line">
                      dataMode={item.snapshot.dataMode} · published {item.snapshot.publishedAt} ·
                      fetched {item.fetchedAt}
                    </p>
                    <p className="meta-line tabular-nums">
                      SHA-256:{' '}
                      {hashes[item.stopId] ? (
                        <code>{hashes[item.stopId]}</code>
                      ) : (
                        <span>Computing…</span>
                      )}
                    </p>
                    <pre>{JSON.stringify(item.snapshot, null, 2)}</pre>
                  </article>
                ))
              )}
            </section>
          </div>
        ) : (
          <div className="protocol-panel" role="tabpanel" id="protocol-panel-simulate" aria-labelledby="protocol-tab-simulate">
            <section className="protocol-section">
              <h3>Hotel Concierge Agent → evaluate_public_case</h3>
              <p className="sidebar-lede">
                This call is <strong>stateless</strong>. It uses only the public requirement case and
                a captured venue snapshot. It has <strong>zero access</strong> to the visitor&apos;s
                PrivatePlannerState.
              </p>
              <p className="meta-line">
                Simulated caller: <code>https://hotel-concierge.example</code> invoking AccessRelay
                coordinator action <code>evaluate_public_case</code>.
              </p>
              <div className="protocol-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  aria-label="Run local simulator"
                  onClick={runExternalAgentSimulation}
                >
                  Run local simulator
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  aria-label="Run via live bridge iframe"
                  disabled={bridgeBusy}
                  onClick={() => void runLiveBridgeEvaluate()}
                >
                  {bridgeBusy ? 'Running live bridge…' : 'Run via live bridge iframe'}
                </button>
              </div>
              {simError ? (
                <p className="inline-error" role="alert">
                  {simError}
                </p>
              ) : null}
              {bridgeError ? (
                <p className="inline-error" role="alert" data-testid="evaluate-bridge-error">
                  {bridgeError}
                </p>
              ) : null}
            </section>

            <section className="protocol-section">
              <h3>Outgoing public payload</h3>
              <pre>
                {JSON.stringify(
                  {
                    action: 'evaluate_public_case',
                    caller: 'Hotel Concierge Agent (simulated)',
                    profile: SAMPLE_EXTERNAL_PROFILE,
                    snapshotVenueId:
                      evidence.find((item) => item.venueId === 'museum-demo')?.venueId ??
                      evidence[0]?.venueId ??
                      null,
                    note: 'Profile and snapshot travel as public JSON; private planner state is never included.',
                  },
                  null,
                  2,
                )}
              </pre>
            </section>

            <section className="protocol-section" aria-live="polite">
              <h3>Local simulator Assessment JSON</h3>
              {assessments ? (
                <pre data-testid="evaluate-public-case-result">
                  {JSON.stringify({ assessments }, null, 2)}
                </pre>
              ) : (
                <p className="sidebar-lede">Run the local simulator to render structured assessments.</p>
              )}
            </section>

            <section className="protocol-section" aria-live="polite">
              <h3>Live bridge iframe Assessment JSON</h3>
              {bridgeAssessments ? (
                <pre data-testid="evaluate-public-case-bridge-result">
                  {JSON.stringify({ source: 'live-bridge-iframe', assessments: bridgeAssessments }, null, 2)}
                </pre>
              ) : (
                <p className="sidebar-lede">
                  Run via the live bridge iframe to prove <code>evaluate_public_case</code> works
                  without a parent-page global.
                </p>
              )}
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}
