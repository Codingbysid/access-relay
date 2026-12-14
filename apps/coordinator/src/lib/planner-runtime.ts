import {
  fallbackTrace,
  latestCapture,
  runGraphTurn,
  type GraphRuntime,
} from './agent-graph.js';
import {
  RESEARCH_GRAPH_LIMITS,
  type AgentExecutionTrace,
  type ExecutionPath,
} from './agent-trace.js';
import { getSharedFundedSession, type FundedSession } from './funded.js';
import {
  researchVenueFacts,
  type ResearchApiResult,
  type ResearchResponse,
} from './research-api.js';

export const PUBLIC_RESEARCH_FIELDS = ['placeId', 'venueName', 'officialWebsiteUrl', 'visitDate'] as const;

export type PublicResearchInput = {
  placeId?: string;
  venueName?: string;
  officialWebsiteUrl: string;
  visitDate?: string;
};

/** Which orchestration actually ran. Never report a direct call as a graph run. */
export type ResearchPath = ExecutionPath;

/** Keep only the public fields the research action is allowed to send. */
export function publicResearchBody(input: PublicResearchInput): Record<string, string> {
  const source = input as unknown as Record<string, unknown>;
  const body: Record<string, string> = {};
  for (const key of PUBLIC_RESEARCH_FIELDS) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) body[key] = value.trim();
  }
  return body;
}

export type InferenceMode =
  | { kind: 'byok'; key: string; router: string; model: string }
  | { kind: 'funded'; session: FundedSession }
  | { kind: 'none'; reason: string };

function readByokSetup(): { key: string; router: string; model: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const key =
      window.sessionStorage.getItem('nsweb-byok-tab-key') ||
      window.sessionStorage.getItem('nsweb-byok-key') ||
      '';
    if (!key || key === 'demo') return null;
    return {
      key,
      router: window.sessionStorage.getItem('nsweb-byok-router') || '',
      model: window.sessionStorage.getItem('nsweb-byok-model') || '',
    };
  } catch {
    return null;
  }
}

/** Decide whether a model-driven graph may run: BYOK first, then the funded gateway. */
export async function resolveInferenceMode(signal?: AbortSignal): Promise<InferenceMode> {
  const byok = readByokSetup();
  if (byok) return { kind: 'byok', ...byok };
  try {
    const session = await getSharedFundedSession(signal);
    if (session.aiEnabled === true) return { kind: 'funded', session };
    return { kind: 'none', reason: 'Funded inference is disabled on this deployment.' };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      kind: 'none',
      reason: `Funded inference is unavailable (${error instanceof Error ? error.message : String(error)}).`,
    };
  }
}

export async function agentRuntimeAvailable(signal?: AbortSignal): Promise<boolean> {
  const mode = await resolveInferenceMode(signal);
  return mode.kind !== 'none';
}

function newRunId(prefix: string): string {
  const random = Math.random().toString(16).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${random}`.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 96);
}

export function isResearchApiResult(value: unknown): value is ResearchApiResult {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['officialWebsiteUrl'] === 'string' &&
    Array.isArray(record['claims']) &&
    Array.isArray(record['pagesFetched']) &&
    Array.isArray(record['warnings']) &&
    typeof record['extractionMode'] === 'string'
  );
}

/** What the model sees from the research action: counts only, never the quotes. */
export function summarizeResearchForModel(payload: unknown): unknown {
  if (!isResearchApiResult(payload)) return { ok: false, note: 'Research returned an unexpected shape.' };
  return {
    ok: true,
    pagesRead: payload.pagesFetched.length,
    claimsFound: payload.claims.length,
    extractionMode: payload.extractionMode,
    ...(payload.fetchStatus && payload.fetchStatus !== 'ok' ? { fetchStatus: payload.fetchStatus } : {}),
    note: 'Full structured result is captured by the browser for local checking. Do not guess facts.',
  };
}

export function buildResearchMessage(body: Record<string, string>): string {
  const fields = Object.entries(body)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
  return [
    'Collect published accessibility text from this venue\'s official public website.',
    'Call website_research_public_venue exactly once with only these public fields, then reply "done".',
    fields,
  ].join('\n');
}

export type ResearchThroughPlannerOptions = {
  /** Test seam: replaces the browser runtime loader. */
  loadRuntime?: () => Promise<GraphRuntime>;
  /** Test seam: replaces the direct API call used for the labelled fallback. */
  directResearch?: typeof researchVenueFacts;
};

/**
 * With funded inference or BYOK active, run the published accessrelay_planner
 * graph (front agent -> specialist -> website_research_public_venue) through the
 * vendored runtime, bounded and abortable. Otherwise (or on failure) call the
 * research API directly and label that path as the deterministic fallback.
 */
export async function researchThroughPlanner(
  input: PublicResearchInput,
  signal?: AbortSignal,
  options: ResearchThroughPlannerOptions = {},
): Promise<{ path: ResearchPath; response: ResearchResponse; trace: AgentExecutionTrace }> {
  const startedAt = new Date().toISOString();
  const runId = newRunId('research');
  const scope = `research:${input.venueName ?? input.officialWebsiteUrl}`;
  const direct = options.directResearch ?? researchVenueFacts;
  const body = publicResearchBody(input);

  const mode = await resolveInferenceMode(signal);
  const fundedAuth = mode.kind === 'funded' ? { token: mode.session.token, runId } : null;

  const runDirect = async (reason: string, attempted?: AgentExecutionTrace) => {
    const response = await direct(input, signal, fundedAuth);
    return {
      path: 'direct-api-fallback' as const,
      response,
      trace: fallbackTrace({ runId, scope, path: 'direct-api-fallback', reason, startedAt, attempted }),
    };
  };

  if (mode.kind === 'none') return runDirect(mode.reason);

  const graph = await runGraphTurn({
    scope,
    runId,
    message: buildResearchMessage(body),
    limits: RESEARCH_GRAPH_LIMITS,
    expectNetwork: 'accessrelay_planner',
    signal,
    funded: mode.kind === 'funded' ? { token: mode.session.token, expiresAt: mode.session.expiresAt } : null,
    byok: mode.kind === 'byok' ? { key: mode.key, router: mode.router, model: mode.model } : null,
    researchHeaders:
      mode.kind === 'funded'
        ? { Authorization: `Bearer ${mode.session.token}`, 'X-AccessRelay-Run-Id': runId }
        : null,
    rules: [
      {
        action: 'research_public_venue',
        sendArgs: body,
        summarize: summarizeResearchForModel,
      },
    ],
    loadRuntime: options.loadRuntime,
  });

  if (graph.ok) {
    const captured = latestCapture(graph.captures, 'research_public_venue');
    if (captured && isResearchApiResult(captured.payload)) {
      return {
        path: 'agent-graph',
        response: { ok: true, result: captured.payload },
        trace: graph.trace,
      };
    }
    return runDirect('The agent graph returned an unexpected research payload.', graph.trace);
  }

  if (graph.aborted) {
    return {
      path: 'agent-graph',
      response: { ok: false, error: 'Request cancelled.', code: 'ABORTED' },
      trace: graph.trace,
    };
  }
  return runDirect(`Agent graph failed: ${graph.error}`, graph.trace);
}
