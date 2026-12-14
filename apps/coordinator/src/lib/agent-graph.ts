/**
 * Execute a published agent graph through the vendored browser runtime (engine.js).
 *
 *   front agent -> internal specialist -> website action / peer network tool
 *
 * Guarantees:
 *  - Strictly bounded: per-turn limits on agent calls, partner calls, model calls
 *    and wall-clock, plus an AbortSignal that stops model calls and tool dispatch.
 *  - Raw action outputs are captured in the browser BEFORE the model sees anything.
 *    The model is shown a compact summary only; the captured payload is the evidence.
 *  - The browser, not the model, chooses the arguments of captured actions (public
 *    values only), so a prompt-injected tool call cannot widen what is sent.
 *  - Never throws for graph failures: callers get ok:false plus a trace, and must
 *    label any direct fallback as such (see agent-trace.ts).
 */
import {
  buildExecutionTrace,
  type AgentExecutionTrace,
  type BusEvent,
  type ExecutionPath,
  type GraphLimits,
  type RawEvidenceCapture,
} from './agent-trace.js';

export type ActionContext = { requestId?: string; signal?: AbortSignal };
export type ActionExecute = (args: Record<string, unknown>, ctx?: ActionContext) => Promise<unknown>;

export type RegistryEntry = {
  ref: string;
  name: string;
  base: string;
  network: string;
  execute: ActionExecute;
};

export type GraphEngine = {
  trace: { events: BusEvent[] };
  top: { network: { name: string }; base: string } | null;
  actions: {
    entries: Map<string, RegistryEntry>;
    register: (scope: { base: string; network: string }, definition: { name: string; execute?: ActionExecute }, execute?: ActionExecute) => string;
  };
  onConsent: ((info: { peerOrigin?: string }) => Promise<string>) | null;
  onActionConfirm: (items: unknown) => Promise<boolean>;
  loadTop: () => Promise<unknown>;
  runTurn: (
    text: string,
    options: { signal?: AbortSignal; limits?: Partial<GraphLimits>; runId?: string },
  ) => Promise<{ text?: string }>;
  _fundedSessionToken?: string;
  _fundedSessionExpiresAt?: number;
};

export type GraphRuntime = {
  Engine: new (options: Record<string, unknown>) => GraphEngine;
};

export type CaptureRule = {
  /** Registered action name, e.g. research_public_venue or get_access_snapshot. */
  action: string;
  /** Exact public arguments the browser sends, regardless of what the model asked. */
  sendArgs: Record<string, string>;
  /** Compact value shown to the model instead of the full payload. */
  summarize: (payload: unknown) => unknown;
};

export type GraphTurnInput = {
  scope: string;
  runId: string;
  message: string;
  limits: GraphLimits;
  rules: CaptureRule[];
  /** Network the top site must publish (fail closed otherwise). */
  expectNetwork: string;
  /** Peer origins the visitor already approved for this run (zero-request rule). */
  approvedPeerOrigins?: string[];
  signal?: AbortSignal;
  funded?: { token: string; expiresAt: string } | null;
  byok?: { key: string; router?: string; model?: string } | null;
  /** Headers the research action should send (funded extraction + run id). */
  researchHeaders?: Record<string, string> | null;
  loadRuntime?: () => Promise<GraphRuntime>;
  originUrl?: string;
  /**
   * Stop the graph as soon as every required raw capture has succeeded (default true).
   * The captured action output is the evidence; the remaining model wrap-up calls only
   * paraphrase it, so they are cancelled instead of costing seconds and quota.
   */
  stopWhenCaptured?: boolean;
};

export type GraphTurnResult =
  | {
      ok: true;
      trace: AgentExecutionTrace;
      captures: RawEvidenceCapture[];
      finalText: string;
      /** Set when the graph errored after the required raw evidence was already captured. */
      warning?: string;
      /** True when the remaining wrap-up model calls were cancelled after the evidence was captured. */
      stoppedAfterCapture?: boolean;
    }
  | {
      ok: false;
      trace: AgentExecutionTrace;
      captures: RawEvidenceCapture[];
      error: string;
      aborted: boolean;
    };

declare global {
  // eslint-disable-next-line no-var
  var __accessrelayResearchHeaders: ((body: unknown) => Record<string, string>) | undefined;
}

export async function loadBrowserRuntime(): Promise<GraphRuntime> {
  const specifier = '/runtime/engine.js';
  return (await import(/* @vite-ignore */ specifier)) as GraphRuntime;
}

function byteLength(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

function sameArgs(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (String(a[key] ?? '') !== String(b[key] ?? '')) return false;
  }
  return true;
}

function abortError(signal: AbortSignal): Error {
  const reason = signal.reason;
  if (reason instanceof Error) return reason;
  return new DOMException(typeof reason === 'string' ? reason : 'Run cancelled', 'AbortError');
}

export async function runGraphTurn(input: GraphTurnInput): Promise<GraphTurnResult> {
  const startedAt = new Date().toISOString();
  const captures: RawEvidenceCapture[] = [];
  let engine: GraphEngine | null = null;
  const runtimeSignal = new AbortController();
  const onOuterAbort = () => runtimeSignal.abort(input.signal?.reason);
  if (input.signal) {
    if (input.signal.aborted) onOuterAbort();
    else input.signal.addEventListener('abort', onOuterAbort, { once: true });
  }

  let stoppedAfterCapture = false;
  const requiredCaptured = () =>
    input.rules.length > 0 &&
    input.rules.every((rule) =>
      captures.some((capture) => capture.action === rule.action && capture.status === 'succeeded'),
    );

  const finish = (error: string | null, aborted: boolean): GraphTurnResult => {
    const built = buildExecutionTrace({
      runId: input.runId,
      scope: input.scope,
      path: 'agent-graph',
      limits: input.limits,
      startedAt,
      finishedAt: new Date().toISOString(),
      busEvents: engine?.trace.events ?? [],
      captures,
    });
    const stoppedEarly = stoppedAfterCapture && (error === null || aborted) && requiredCaptured();
    const trace: AgentExecutionTrace = stoppedEarly
      ? {
          ...built,
          entries: [
            // Spans still open when the wrap-up was cancelled are shown as cancelled, not running.
            ...built.entries.map((entry) =>
              entry.status === 'running' ? { ...entry, status: 'cancelled' as const } : entry,
            ),
            {
              id: 'stopped-after-capture',
              kind: 'info',
              label: 'Stopped after raw evidence was captured',
              depth: 1,
              status: 'ok',
              detail: {
                note: 'The remaining model wrap-up calls only paraphrase the captured output, so they were cancelled.',
              },
            },
          ],
        }
      : built;
    input.signal?.removeEventListener('abort', onOuterAbort);
    if (stoppedEarly) {
      return { ok: true, trace, captures, finalText: '', stoppedAfterCapture: true };
    }
    if (error === null) {
      return { ok: true, trace, captures, finalText: '' };
    }
    // The required raw evidence was captured before the failure (for example the
    // final model summary hit a quota). The evidence is the product; keep it, and say so.
    if (!aborted && requiredCaptured()) {
      return { ok: true, trace, captures, finalText: '', warning: error };
    }
    return { ok: false, trace, captures, error, aborted };
  };

  try {
    if (runtimeSignal.signal.aborted) throw abortError(runtimeSignal.signal);
    const runtime = await (input.loadRuntime ?? loadBrowserRuntime)();
    const originUrl =
      input.originUrl ?? (typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    engine = new runtime.Engine({
      originUrl,
      ...(input.byok?.key
        ? { byokKey: input.byok.key, routerOverride: input.byok.router || '', modelOverride: input.byok.model || '' }
        : {}),
    });
    if (input.funded && !input.byok?.key) {
      engine._fundedSessionToken = input.funded.token;
      const expires = Date.parse(input.funded.expiresAt);
      engine._fundedSessionExpiresAt = Number.isFinite(expires) ? expires - 30_000 : Date.now() + 25 * 60_000;
    }
    // The visitor already approved these origins in the adapter consent gate. The
    // runtime reports peers as host names, so compare hosts.
    const approvedHosts = new Set((input.approvedPeerOrigins ?? []).map(hostOf));
    engine.onConsent = async (info) => {
      const host = info?.peerOrigin ? hostOf(info.peerOrigin) : '';
      return host && approvedHosts.has(host) ? 'allow' : 'decline';
    };
    engine.onActionConfirm = async () => false; // no irreversible website actions in this flow

    await engine.loadTop();
    if (engine.top?.network.name !== input.expectNetwork) {
      throw new Error(`Loaded ${engine.top?.network.name ?? 'nothing'} instead of ${input.expectNetwork}.`);
    }

    const onRequiredCaptured = () => {
      if (input.stopWhenCaptured === false || stoppedAfterCapture || !requiredCaptured()) return;
      stoppedAfterCapture = true;
      // Let the action hand its summary back first, then cancel the wrap-up model calls.
      setTimeout(() => {
        runtimeSignal.abort(new DOMException('Required evidence captured.', 'AbortError'));
      }, 0);
    };
    installCaptureHooks(engine, input, captures, onRequiredCaptured);

    const turn = engine.runTurn(input.message, {
      signal: runtimeSignal.signal,
      limits: input.limits,
      runId: input.runId,
    });
    // Return to the caller as soon as the run is cancelled, even if a provider is slow to stop.
    const cancelled = new Promise<never>((_, reject) => {
      const reject_ = () => reject(abortError(runtimeSignal.signal));
      if (runtimeSignal.signal.aborted) reject_();
      else runtimeSignal.signal.addEventListener('abort', reject_, { once: true });
    });
    turn.catch(() => undefined);
    const result = await Promise.race([turn, cancelled]);

    if (!requiredCaptured()) {
      const missing = input.rules.filter(
        (rule) => !captures.some((capture) => capture.action === rule.action && capture.status === 'succeeded'),
      );
      throw new Error(
        `The agent graph finished without a captured ${missing.map((rule) => rule.action).join(', ')} result.`,
      );
    }
    const done = finish(null, false);
    return done.ok ? { ...done, finalText: String(result?.text ?? '').slice(0, 400) } : done;
  } catch (error) {
    const aborted =
      runtimeSignal.signal.aborted ||
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError');
    return finish(error instanceof Error ? error.message : String(error), aborted);
  }
}

function hostOf(value: string): string {
  if (!value.includes('://')) return value;
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

function normalizeOrigin(value: string): string {
  try {
    return new URL(value, 'https://placeholder.invalid').origin;
  } catch {
    return value;
  }
}

function installCaptureHooks(
  engine: GraphEngine,
  input: GraphTurnInput,
  captures: RawEvidenceCapture[],
  onCaptured: () => void,
): void {
  const rules = new Map(input.rules.map((rule) => [rule.action, rule] as const));

  const wrap = (base: string, name: string, execute: ActionExecute): ActionExecute => {
    const rule = rules.get(name);
    if (!rule) return execute;
    return async (modelArgs, ctx) => {
      const sentArgs = { ...rule.sendArgs };
      const overridden = !sameArgs(modelArgs ?? {}, sentArgs);
      const capturedAt = new Date().toISOString();
      const record = (extra: Partial<RawEvidenceCapture> & Pick<RawEvidenceCapture, 'status' | 'payload' | 'modelSummary'>) => {
        captures.push({
          action: name,
          origin: normalizeOrigin(base),
          requestId: ctx?.requestId ?? null,
          capturedAt,
          bytes: byteLength(extra.payload),
          modelArgs: modelArgs ?? {},
          sentArgs,
          argsOverridden: overridden,
          ...extra,
        });
      };
      // Funded extraction headers apply to this call only (read synchronously by the action).
      const previousHook = globalThis.__accessrelayResearchHeaders;
      if (name === 'research_public_venue' && input.researchHeaders) {
        const headers = input.researchHeaders;
        globalThis.__accessrelayResearchHeaders = () => ({ ...headers });
      }
      let pending: Promise<unknown>;
      try {
        pending = execute(sentArgs, ctx);
      } finally {
        globalThis.__accessrelayResearchHeaders = previousHook;
      }
      let payload: unknown;
      try {
        payload = await pending;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        record({ status: 'failed', error: message, payload: null, modelSummary: { error: message.slice(0, 200) } });
        throw error;
      }
      const modelSummary = rule.summarize(payload);
      record({ status: 'succeeded', payload, modelSummary });
      onCaptured();
      return modelSummary;
    };
  };

  for (const entry of engine.actions.entries.values()) {
    entry.execute = wrap(entry.base, entry.name, entry.execute);
  }
  const originalRegister = engine.actions.register.bind(engine.actions);
  engine.actions.register = (scope, definition, execute) =>
    originalRegister(scope, definition, wrap(scope.base, definition.name, execute ?? definition.execute!));
}

export function latestCapture(
  captures: RawEvidenceCapture[],
  action: string,
): RawEvidenceCapture | undefined {
  for (let index = captures.length - 1; index >= 0; index -= 1) {
    const capture = captures[index]!;
    if (capture.action === action && capture.status === 'succeeded') return capture;
  }
  return undefined;
}

export function fallbackTrace(input: {
  runId: string;
  scope: string;
  path: Exclude<ExecutionPath, 'agent-graph'>;
  reason: string;
  startedAt: string;
  /** The failed graph attempt, kept so the trace never hides what was tried. */
  attempted?: AgentExecutionTrace;
  captures?: RawEvidenceCapture[];
}): AgentExecutionTrace {
  const base = buildExecutionTrace({
    runId: input.runId,
    scope: input.scope,
    path: input.path,
    fallbackReason: input.reason,
    startedAt: input.startedAt,
    finishedAt: new Date().toISOString(),
    captures: input.captures,
  });
  return input.attempted ? { ...base, attemptedGraph: input.attempted } : base;
}
