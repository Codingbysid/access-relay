/**
 * Structured Agent Execution Trace.
 *
 * Built from the vendored runtime's TraceBus events plus the raw action outputs
 * captured by the browser before any model paraphrasing. Only whitelisted,
 * bounded fields are copied, so the trace never carries keys, tokens, requirement
 * profiles or full prompts.
 */

export type ExecutionPath = 'agent-graph' | 'direct-bridge-fallback' | 'direct-api-fallback';

export const EXECUTION_PATH_LABEL: Record<ExecutionPath, string> = {
  'agent-graph': 'Agent graph (browser runtime)',
  'direct-bridge-fallback': 'Deterministic direct bridge (fallback)',
  'direct-api-fallback': 'Deterministic direct API call (fallback)',
};

/** Label for a stored path. Older saved outings used 'agent-runtime' / 'deterministic-fallback'. */
export function labelForStoredPath(path: string): string {
  if (path in EXECUTION_PATH_LABEL) return EXECUTION_PATH_LABEL[path as ExecutionPath];
  if (path === 'deterministic-fallback') return EXECUTION_PATH_LABEL['direct-api-fallback'];
  // 'agent-runtime' was recorded when the action was executed directly, not through the graph.
  if (path === 'agent-runtime') return 'Direct action call (saved before agent-graph execution)';
  return path;
}

export type GraphLimits = {
  maxAgentCalls: number;
  maxRemoteCalls: number;
  maxModelCalls: number;
  deadlineMs: number;
  /** Sampling temperature for routing turns (funded gateway only). */
  temperature?: number;
  /** Output token cap per routing turn (funded gateway only); tool calls are short. */
  maxOutputTokens?: number;
  /** Thinking budget for routing turns (funded gateway only). Routing needs no deep reasoning. */
  reasoningEffort?: 'low';
};

/** Research graph: front agent (+ optional specialist) and one website tool call. */
export const RESEARCH_GRAPH_LIMITS: GraphLimits = {
  maxAgentCalls: 3,
  maxRemoteCalls: 0,
  maxModelCalls: 4,
  deadlineMs: 45_000,
  temperature: 0,
  // Thinking tokens count toward the cap, so leave room for them even at low effort.
  maxOutputTokens: 1024,
  reasoningEffort: 'low',
};

/** Peer graph: front -> researcher -> peer front -> peer reader -> bridge action. */
export const PEER_GRAPH_LIMITS: GraphLimits = {
  maxAgentCalls: 6,
  maxRemoteCalls: 1,
  maxModelCalls: 10,
  deadlineMs: 60_000,
  temperature: 0,
  // Thinking tokens count toward the cap, so leave room for them even at low effort.
  maxOutputTokens: 1024,
  reasoningEffort: 'low',
};

export type TraceStatus = 'running' | 'ok' | 'error' | 'cancelled';

export type AgentTraceEntryKind =
  | 'path'
  | 'agent'
  | 'model_call'
  | 'tool'
  | 'peer_fetch'
  | 'peer_call'
  | 'peer_receipt'
  | 'raw_evidence'
  | 'limit'
  | 'info';

export type AgentTraceEntry = {
  id: string;
  kind: AgentTraceEntryKind;
  label: string;
  depth: number;
  status: TraceStatus;
  durationMs?: number;
  origin?: string;
  detail?: Record<string, unknown>;
};

export type RawEvidenceCapture = {
  action: string;
  origin: string;
  requestId: string | null;
  capturedAt: string;
  bytes: number;
  /** Arguments the model asked for. */
  modelArgs: Record<string, unknown>;
  /** Arguments the browser actually sent (exact public values). */
  sentArgs: Record<string, unknown>;
  argsOverridden: boolean;
  status: 'succeeded' | 'failed';
  error?: string;
  /** Raw structured action output. Public venue data only. */
  payload: unknown;
  /** What the model was shown instead of the full payload. */
  modelSummary: unknown;
};

export type AgentExecutionTrace = {
  runId: string;
  scope: string;
  path: ExecutionPath;
  pathLabel: string;
  fallbackReason?: string;
  limits?: GraphLimits;
  startedAt: string;
  finishedAt: string;
  entries: AgentTraceEntry[];
  rawEvidence: RawEvidenceCapture[];
  /** Present on a fallback trace when an agent graph was tried first and failed. */
  attemptedGraph?: AgentExecutionTrace;
};

export type BusEvent = Record<string, unknown> & { phase?: string; kind?: string; id?: string };

const MAX_TEXT = 240;

function text(value: unknown, max = MAX_TEXT): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

function stringList(value: unknown, max = 12): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((item): item is string => typeof item === 'string').slice(0, max);
  return items.length ? items : undefined;
}

function toStatus(value: unknown, phase: string | undefined): TraceStatus {
  if (phase !== 'end') return 'running';
  if (value === 'error') return 'error';
  if (value === 'steered') return 'cancelled';
  return 'ok';
}

function safeArgs(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (/key|token|secret|authorization|password/i.test(key)) continue;
    out[key] = typeof child === 'string' ? text(child, 160) : child;
  }
  return out;
}

function usageTokens(value: unknown): number | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const total = (value as Record<string, unknown>)['total_tokens'];
  return typeof total === 'number' ? total : undefined;
}

type MutableEntry = AgentTraceEntry & { parentId: string | null };

/**
 * Convert runtime TraceBus events into the bounded, structured trace the UI shows.
 * Spans appear in start order; notes (limits, consent) are appended in place.
 */
export function entriesFromBusEvents(events: BusEvent[]): AgentTraceEntry[] {
  const order: MutableEntry[] = [];
  const bySpan = new Map<string, MutableEntry>();

  const depthOf = (parentId: string | null): number => {
    let depth = 0;
    let cursor = parentId;
    while (cursor && bySpan.has(cursor) && depth < 12) {
      depth += 1;
      cursor = bySpan.get(cursor)!.parentId;
    }
    return depth;
  };

  for (const event of events) {
    const phase = typeof event.phase === 'string' ? event.phase : undefined;
    const kind = typeof event.kind === 'string' ? event.kind : '';
    const id = typeof event.id === 'string' ? event.id : '';
    const parentId = typeof event.parent === 'string' ? event.parent : null;

    if (phase === 'note') {
      if (kind === 'composition_limit') {
        order.push({
          id: `note-${order.length}`,
          parentId,
          kind: 'limit',
          label: 'Graph limit reached',
          depth: depthOf(parentId),
          status: 'error',
          origin: text(event.origin, 80),
          detail: { reason: text(event.reason), agent: text(event.agent, 80) },
        });
      } else if (kind === 'consent') {
        order.push({
          id: `note-${order.length}`,
          parentId,
          kind: 'info',
          label: `Consent ${String(event.decision ?? 'recorded')}`,
          depth: depthOf(parentId),
          status: 'ok',
          origin: text(event.peerOrigin, 80),
        });
      } else if (kind === 'composition_skip') {
        order.push({
          id: `note-${order.length}`,
          parentId,
          kind: 'limit',
          label: 'Peer call skipped',
          depth: depthOf(parentId),
          status: 'ok',
          detail: { reason: text(event.reason) },
        });
      }
      continue;
    }

    if (!id) continue;
    const existing = bySpan.get(id);

    if (phase === 'start' || (!existing && phase === 'end')) {
      const entry = describeSpan(kind, event, phase, depthOf(parentId));
      if (!entry) continue;
      const mutable: MutableEntry = { ...entry, id, parentId };
      bySpan.set(id, mutable);
      order.push(mutable);
      continue;
    }

    if (existing && (phase === 'end' || phase === 'update')) {
      mergeSpan(existing, kind || existing.kind, event, phase);
    }
  }

  return order.map(({ parentId: _parent, ...entry }) => entry);
}

function describeSpan(
  kind: string,
  event: BusEvent,
  phase: string | undefined,
  depth: number,
): Omit<MutableEntry, 'id' | 'parentId'> | null {
  const status = toStatus(event.status, phase);
  const durationMs = typeof event.durationMs === 'number' ? Math.round(event.durationMs) : undefined;
  switch (kind) {
    case 'run':
      return { kind: 'agent', label: 'Run started', depth, status, durationMs };
    case 'agent':
      return {
        kind: 'agent',
        label: `Agent ${text(event.agent, 80) ?? 'unknown'}`,
        depth,
        status,
        durationMs,
        origin: text(event.origin, 80),
        detail: {
          network: text(event.network, 80),
          topFrontAgent: event.isTopFrontMan === true,
          runner: text(event.runner, 24),
        },
      };
    case 'model_call':
      return {
        kind: 'model_call',
        label: `Model call ${text(event.model, 60) ?? ''}`.trim(),
        depth,
        status,
        durationMs,
        origin: text(event.routerHost, 80) ?? text(event.origin, 80),
        detail: {
          requestedTools: stringList(event.toolNames),
          keySource: text(event.keySource, 80),
        },
      };
    case 'tool':
      return {
        kind: 'tool',
        label: `Tool ${text(event.tool, 80) ?? 'unknown'}`,
        depth,
        status,
        durationMs,
        origin: text(event.origin, 80),
        detail: { toolKind: text(event.toolKind, 24), args: safeArgs(event.args) },
      };
    case 'remote_fetch':
      return {
        kind: 'peer_fetch',
        label: `Fetch partner network ${text(event.peerOrigin, 80) ?? ''}`.trim(),
        depth,
        status,
        durationMs,
        origin: text(event.peerOrigin, 80),
      };
    case 'remote_call':
      return {
        kind: 'peer_call',
        label: `Run partner network ${text(event.network, 80) ?? ''}`.trim(),
        depth,
        status,
        durationMs,
        origin: text(event.peerOrigin, 80),
        detail: { method: text(event.method, 40) },
      };
    default:
      return null;
  }
}

function mergeSpan(entry: MutableEntry, kind: string, event: BusEvent, phase: string | undefined): void {
  if (phase !== 'end') return;
  entry.status = toStatus(event.status, 'end');
  if (typeof event.durationMs === 'number') entry.durationMs = Math.round(event.durationMs);
  const detail: Record<string, unknown> = { ...(entry.detail ?? {}) };
  const error = text(event.error);
  if (error) detail['error'] = error;
  if (kind === 'model_call') {
    detail['finishReason'] = text(event.finishReason, 40);
    detail['toolCalls'] = stringList(event.toolCalls);
    detail['totalTokens'] = usageTokens(event.usage);
    detail['respModel'] = text(event.respModel, 60);
  } else if (kind === 'tool') {
    detail['resultPreview'] = text(event.resultPreview);
  } else if (kind === 'remote_call') {
    detail['responsePreview'] = text(event.responsePreview);
  } else if (kind === 'remote_fetch') {
    detail['network'] = text(event.network, 80);
    detail['brand'] = text(event.brand, 80);
  }
  entry.detail = Object.fromEntries(Object.entries(detail).filter(([, value]) => value !== undefined));
}

export function entriesFromCaptures(captures: RawEvidenceCapture[]): AgentTraceEntry[] {
  const entries: AgentTraceEntry[] = [];
  captures.forEach((capture, index) => {
    entries.push({
      id: `receipt-${index}`,
      kind: 'peer_receipt',
      label: `Action receipt ${capture.action}`,
      depth: 1,
      status: capture.status === 'succeeded' ? 'ok' : 'error',
      origin: capture.origin,
      detail: {
        requestId: capture.requestId,
        status: capture.status,
        argsOverridden: capture.argsOverridden,
        error: capture.error,
      },
    });
    entries.push({
      id: `evidence-${index}`,
      kind: 'raw_evidence',
      label: `Raw evidence captured: ${capture.action}`,
      depth: 1,
      status: capture.status === 'succeeded' ? 'ok' : 'error',
      origin: capture.origin,
      detail: { bytes: capture.bytes, capturedAt: capture.capturedAt, modelSaw: capture.modelSummary },
    });
  });
  return entries;
}

export function buildExecutionTrace(input: {
  runId: string;
  scope: string;
  path: ExecutionPath;
  fallbackReason?: string;
  limits?: GraphLimits;
  startedAt: string;
  finishedAt: string;
  busEvents?: BusEvent[];
  captures?: RawEvidenceCapture[];
}): AgentExecutionTrace {
  const pathLabel = EXECUTION_PATH_LABEL[input.path];
  const pathEntry: AgentTraceEntry = {
    id: 'path',
    kind: 'path',
    label: pathLabel,
    depth: 0,
    status: input.path === 'agent-graph' ? 'ok' : 'error',
    detail: input.fallbackReason ? { reason: input.fallbackReason } : undefined,
  };
  const captures = input.captures ?? [];
  return {
    runId: input.runId,
    scope: input.scope,
    path: input.path,
    pathLabel,
    ...(input.fallbackReason ? { fallbackReason: input.fallbackReason } : {}),
    ...(input.limits ? { limits: input.limits } : {}),
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    entries: [pathEntry, ...entriesFromBusEvents(input.busEvents ?? []), ...entriesFromCaptures(captures)],
    rawEvidence: captures,
  };
}

/** True only when the trace shows a real graph run that entered at least one agent. */
export function traceShowsGraphExecution(trace: AgentExecutionTrace): boolean {
  return (
    trace.path === 'agent-graph' &&
    trace.entries.some((entry) => entry.kind === 'agent' && entry.label.startsWith('Agent ')) &&
    trace.entries.some((entry) => entry.kind === 'tool')
  );
}

export function summarizeTraces(traces: AgentExecutionTrace[]): string {
  if (traces.length === 0) return 'No agent runs yet.';
  const graph = traces.filter((trace) => trace.path === 'agent-graph').length;
  const fallback = traces.length - graph;
  const parts: string[] = [];
  if (graph) parts.push(`${graph} agent graph run${graph === 1 ? '' : 's'}`);
  if (fallback) parts.push(`${fallback} deterministic fallback${fallback === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
