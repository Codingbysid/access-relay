import {
  buildPublicResearchTask,
  createConsentGate,
  createEvidenceStore,
  createRunController,
  sanitizeTraceEvent,
  type PublicResearchTask,
} from '@accessrelay/agent-adapter';
import { evaluate } from '@accessrelay/access-engine';
import type { RequirementProfile } from '@accessrelay/contracts';
import { ActionBridgeClient } from './action-bridge.js';
import { fallbackTrace, latestCapture, runGraphTurn, type GraphTurnInput } from './agent-graph.js';
import {
  EXECUTION_PATH_LABEL,
  PEER_GRAPH_LIMITS,
  type AgentExecutionTrace,
} from './agent-trace.js';
import type { InferenceMode } from './planner-runtime.js';
import type { StopEvidence } from '../types.js';

export type ConsentPrompt = (input: {
  runId: string;
  task: PublicResearchTask;
}) => Promise<boolean>;

export type PeerStopConfig = {
  stopId: string;
  label: string;
  venueId: string;
  destinationOrigin: string;
  networkName: string;
};

export type PeerRunEvent = Record<string, unknown>;

export type PeerLoadHandle = {
  runId: string;
  cancel: () => void;
  done: Promise<StopEvidence[]>;
};

export function resolveSameOriginUrl(path: string, expectedOrigin: string, label: string): string {
  const normalizedExpected = new URL(expectedOrigin).origin;
  const resolved = new URL(path, `${normalizedExpected}/`);
  if (resolved.origin !== normalizedExpected) {
    throw new Error(`${label} origin mismatch: expected ${normalizedExpected}, got ${resolved.origin}.`);
  }
  return resolved.href;
}

const MAX_PEER_SNAPSHOT_BYTES = 512_000;

export function selectNetworkByName(
  networks: Array<{ name?: string; hocon?: string }> | undefined,
  networkName: string,
): { name: string; hocon?: string } | null {
  if (!networks || networks.length === 0) return null;
  const match = networks.find((entry) => entry.name === networkName);
  if (!match?.name) return null;
  return { name: match.name, hocon: match.hocon };
}

export function assertPayloadWithinBounds(payload: unknown, maxBytes = MAX_PEER_SNAPSHOT_BYTES): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    throw new Error('Peer snapshot payload is not JSON-serializable.');
  }
  if (serialized === undefined) {
    throw new Error('Peer snapshot payload is empty.');
  }
  if (serialized.length > maxBytes) {
    throw new Error(`Peer snapshot exceeds size bound of ${maxBytes} bytes.`);
  }
}

/** What the model sees from get_access_snapshot: identity only, never the full snapshot. */
export function summarizeSnapshotForModel(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object') return { ok: false, note: 'Unexpected snapshot shape.' };
  const record = payload as Record<string, unknown>;
  return {
    ok: true,
    venueId: typeof record['venueId'] === 'string' ? record['venueId'] : null,
    revision: typeof record['revision'] === 'number' ? record['revision'] : null,
    dataMode: typeof record['dataMode'] === 'string' ? record['dataMode'] : null,
    publishedAt: typeof record['publishedAt'] === 'string' ? record['publishedAt'] : null,
    note: 'Full snapshot captured by the browser for local checking. Report only these values.',
  };
}

export function buildPeerGraphMessage(input: { label: string; venueId: string; visitDate: string }): string {
  return [
    `Collect the published access snapshot for ${input.label} from its approved partner site.`,
    'Ask the partner for only the public venue id and visit date below. Do not include anything else.',
    `venueId: ${input.venueId}`,
    `visitDate: ${input.visitDate}`,
  ].join('\n');
}

export function loadStopsViaPeerBridge(input: {
  stops: PeerStopConfig[];
  visitDate: string;
  profile: RequirementProfile;
  evaluationTime: string;
  promptConsent: ConsentPrompt;
  onEvent: (event: PeerRunEvent) => void;
  /** Receives one structured Agent Execution Trace per stop. */
  onTrace?: (trace: AgentExecutionTrace) => void;
  /** Model-driven graph is used only when this resolves to funded inference or BYOK. */
  inference?: InferenceMode;
  /** Test seam. */
  runGraph?: (input: GraphTurnInput) => ReturnType<typeof runGraphTurn>;
  signal?: AbortSignal;
}): PeerLoadHandle {
  const controller = createRunController(
    () => `run-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 10)}`,
  );
  const run = controller.start();
  controller.setState(run.runId, 'loading');

  const combined = new AbortController();
  const onOuterAbort = () => combined.abort(input.signal?.reason);
  if (input.signal) {
    if (input.signal.aborted) onOuterAbort();
    else input.signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  run.signal.addEventListener(
    'abort',
    () => combined.abort(run.signal.reason),
    { once: true },
  );

  const done = (async () => {
    const consent = createConsentGate({
      prompt: async (request) => input.promptConsent({ runId: request.runId, task: request.task }),
      now: () => input.evaluationTime,
    });
    const evidence = createEvidenceStore();
    const fetchedAt = input.evaluationTime;
    const results: StopEvidence[] = [];

    const push = (event: PeerRunEvent) => {
      if (!controller.isActive(run.runId) && controller.state(run.runId) === 'cancelled') {
        return;
      }
      input.onEvent(sanitizeTraceEvent(event) as PeerRunEvent);
    };

    try {
      for (const stop of input.stops) {
        if (combined.signal.aborted || !controller.isActive(run.runId)) {
          throw new DOMException('Run cancelled', 'AbortError');
        }
        const task = buildPublicResearchTask({
          venueId: stop.venueId,
          visitDate: input.visitDate,
          destinationOrigin: stop.destinationOrigin,
          networkName: stop.networkName,
        });

        controller.setState(run.runId, 'awaiting_consent');
        push({ source: 'adapter', type: 'awaiting_consent', task });
        const decision = await consent.requestConsent({ runId: run.runId, task });
        if (!controller.isActive(run.runId)) {
          throw new DOMException('Run cancelled', 'AbortError');
        }
        if (!decision.allowed) {
          push({
            source: 'adapter',
            type: 'consent_denied',
            origin: task.destinationOrigin,
            decidedAt: decision.decidedAt,
          });
          push({ source: 'adapter', type: 'denied_no_contact', origin: task.destinationOrigin });
          // Zero-request rule: do not fetch manifest, network, bridge, or API for this origin.
          continue;
        }

        push({
          source: 'adapter',
          type: 'consent_allowed',
          origin: task.destinationOrigin,
          decidedAt: decision.decidedAt,
          payload: task,
        });

        controller.setState(run.runId, 'loading');
        const manifestUrl = `${task.destinationOrigin}/agent-manifest.json`;
        push({ source: 'adapter', type: 'loading_manifest', url: manifestUrl });
        const manifestResp = await fetch(manifestUrl, { redirect: 'error', signal: combined.signal });
        if (!manifestResp.ok) throw new Error(`manifest fetch failed for ${stop.venueId}`);
        const manifest = (await manifestResp.json()) as {
          brand?: string;
          networks?: Array<{ name?: string; hocon?: string }>;
          actions?: { bridge?: string };
        };
        if (!controller.isActive(run.runId)) {
          throw new DOMException('Run cancelled', 'AbortError');
        }

        const selectedNetwork = selectNetworkByName(manifest.networks, stop.networkName);
        if (!selectedNetwork) {
          throw new Error(
            `Network "${stop.networkName}" not found in agent-manifest.json for ${stop.venueId}.`,
          );
        }
        push({
          source: 'adapter',
          type: 'network_loaded',
          origin: task.destinationOrigin,
          network: selectedNetwork.name,
        });

        const networkPath = selectedNetwork.hocon || `./${stop.networkName}.network.json`;
        const networkUrl = resolveSameOriginUrl(
          networkPath,
          task.destinationOrigin,
          'Peer network URL',
        );
        const networkResp = await fetch(networkUrl, { redirect: 'error', signal: combined.signal });
        if (!networkResp.ok) throw new Error(`network fetch failed for ${stop.venueId}`);
        push({ source: 'adapter', type: 'peer_network_fetched', url: networkUrl });

        if (!manifest.actions?.bridge) throw new Error(`No bridge declared for ${stop.venueId}`);
        const bridgeUrl = resolveSameOriginUrl(
          manifest.actions.bridge,
          task.destinationOrigin,
          'Peer bridge URL',
        );
        const stopStarted = new Date().toISOString();
        const stopRunId = `${run.runId}-${stop.stopId}`.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 96);
        const stopScope = `peer:${stop.venueId}`;
        let rawSnapshot: unknown;
        let attempted: AgentExecutionTrace | undefined;
        let fallbackReason: string;

        if (input.inference && input.inference.kind !== 'none') {
          controller.setState(run.runId, 'running');
          push({
            source: 'adapter',
            type: 'execution_path',
            path: 'agent-graph',
            label: EXECUTION_PATH_LABEL['agent-graph'],
            stopId: stop.stopId,
            limits: PEER_GRAPH_LIMITS,
          });
          const mode = input.inference;
          const graph = await (input.runGraph ?? runGraphTurn)({
            scope: stopScope,
            runId: stopRunId,
            message: buildPeerGraphMessage({
              label: stop.label,
              venueId: stop.venueId,
              visitDate: input.visitDate,
            }),
            limits: PEER_GRAPH_LIMITS,
            expectNetwork: 'accessrelay_planner',
            approvedPeerOrigins: [task.destinationOrigin],
            signal: combined.signal,
            funded: mode.kind === 'funded' ? { token: mode.session.token, expiresAt: mode.session.expiresAt } : null,
            byok: mode.kind === 'byok' ? { key: mode.key, router: mode.router, model: mode.model } : null,
            rules: [
              {
                action: 'get_access_snapshot',
                sendArgs: { venueId: stop.venueId },
                summarize: summarizeSnapshotForModel,
              },
            ],
          });
          if (!controller.isActive(run.runId)) {
            throw new DOMException('Run cancelled', 'AbortError');
          }
          const captured = graph.ok ? latestCapture(graph.captures, 'get_access_snapshot') : undefined;
          if (graph.ok && captured) {
            rawSnapshot = captured.payload;
            input.onTrace?.(graph.trace);
            push({
              source: 'adapter',
              type: 'agent_graph_completed',
              stopId: stop.stopId,
              agentEntries: graph.trace.entries.filter((entry) => entry.kind === 'agent').length,
              toolEntries: graph.trace.entries.filter((entry) => entry.kind === 'tool').length,
              rawEvidenceBytes: captured.bytes,
            });
          } else {
            if (!graph.ok && graph.aborted) {
              throw new DOMException('Run cancelled', 'AbortError');
            }
            attempted = graph.trace;
            fallbackReason = graph.ok
              ? 'The agent graph finished without a captured snapshot.'
              : `Agent graph failed: ${graph.error}`;
          }
        } else {
          fallbackReason =
            input.inference?.kind === 'none'
              ? input.inference.reason
              : 'Funded inference or BYOK is not active.';
        }

        if (rawSnapshot === undefined) {
          push({
            source: 'adapter',
            type: 'execution_path',
            path: 'direct-bridge-fallback',
            label: EXECUTION_PATH_LABEL['direct-bridge-fallback'],
            stopId: stop.stopId,
            reason: fallbackReason!,
          });
          const client = new ActionBridgeClient(bridgeUrl, manifest.brand);
          try {
            await client.connect(combined.signal);
            if (!controller.isActive(run.runId)) {
              throw new DOMException('Run cancelled', 'AbortError');
            }
            push({
              source: 'adapter',
              type: 'bridge_connected',
              origin: task.destinationOrigin,
              bridgeUrl,
            });
            const catalog = (await client.request('catalog', {}, combined.signal)) as Array<{
              name: string;
            }>;
            push({
              source: 'adapter',
              type: 'bridge_catalog',
              actions: catalog.map((item) => item.name),
            });

            controller.setState(run.runId, 'running');
            rawSnapshot = await client.request(
              'execute',
              {
                name: 'get_access_snapshot',
                args: { venueId: stop.venueId },
                requestId: `coord-${run.runId}-${stop.stopId}`,
              },
              combined.signal,
            );
          } finally {
            client.dispose();
          }
          input.onTrace?.(
            fallbackTrace({
              runId: stopRunId,
              scope: stopScope,
              path: 'direct-bridge-fallback',
              reason: fallbackReason!,
              startedAt: stopStarted,
              attempted,
            }),
          );
        }

        {
          if (!controller.isActive(run.runId)) {
            throw new DOMException('Run cancelled', 'AbortError');
          }

          assertPayloadWithinBounds(rawSnapshot);

          // Capture structured action output before any LLM paraphrasing.
          const captured = evidence.captureActionResult({
            runId: run.runId,
            action: 'get_access_snapshot',
            origin: task.destinationOrigin,
            result: rawSnapshot,
            evaluationTime: input.evaluationTime,
          });
          if (captured.venueId !== stop.venueId) {
            throw new Error(
              `Snapshot venueId mismatch: requested ${stop.venueId}, got ${captured.venueId}.`,
            );
          }
          push({
            source: 'adapter',
            type: 'typed_evidence_captured',
            action: captured.action,
            origin: captured.origin,
            venueId: captured.venueId,
            revision: captured.revision,
          });

          const assessments = evaluate(input.profile, captured.snapshot, input.evaluationTime);
          push({
            source: 'adapter',
            type: 'local_assessment',
            venueId: captured.venueId,
            revision: captured.revision,
            statuses: assessments.map((item) => ({
              visitOptionId: item.visitOptionId,
              status: item.status,
            })),
          });

          results.push({
            stopId: stop.stopId,
            venueId: stop.venueId,
            label: stop.label,
            snapshot: captured.snapshot,
            assessments,
            fetchedAt,
            etag: null,
          });
        }
      }

      controller.setState(run.runId, 'completed');
      return results;
    } catch (error) {
      if (controller.state(run.runId) !== 'cancelled') {
        controller.setState(run.runId, 'failed');
      }
      throw error;
    } finally {
      input.signal?.removeEventListener('abort', onOuterAbort);
    }
  })();

  return {
    runId: run.runId,
    cancel: () => controller.cancel(run.runId),
    done,
  };
}
