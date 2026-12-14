import { describe, expect, it, vi } from 'vitest';
import {
  latestCapture,
  runGraphTurn,
  type ActionExecute,
  type GraphEngine,
  type GraphRuntime,
  type GraphTurnInput,
} from './agent-graph.js';
import { PEER_GRAPH_LIMITS, RESEARCH_GRAPH_LIMITS, type BusEvent } from './agent-trace.js';

const BASE = 'https://plan.example';

type Script = (engine: FakeEngine, options: Parameters<GraphEngine['runTurn']>[1]) => Promise<{ text?: string }>;

class FakeEngine implements GraphEngine {
  trace = { events: [] as BusEvent[] };
  top: GraphEngine['top'] = { network: { name: 'accessrelay_planner' }, base: BASE };
  actions: GraphEngine['actions'];
  onConsent: GraphEngine['onConsent'] = null;
  onActionConfirm: GraphEngine['onActionConfirm'] = async () => true;
  runTurnOptions: Parameters<GraphEngine['runTurn']>[1] | null = null;
  seenHeaders: Array<Record<string, string>> = [];
  private readonly script: Script;
  private readonly rawAction: ActionExecute;

  constructor(script: Script, rawAction: ActionExecute) {
    this.script = script;
    this.rawAction = rawAction;
    const entries = new Map<string, import('./agent-graph.js').RegistryEntry>();
    this.actions = {
      entries,
      register: (scope, definition, execute) => {
        const ref = `${scope.base}/${scope.network}#${definition.name}`;
        entries.set(ref, {
          ref,
          name: definition.name,
          base: scope.base,
          network: scope.network,
          execute: (execute ?? definition.execute)!,
        });
        return ref;
      },
    };
  }

  async loadTop(): Promise<unknown> {
    this.actions.register({ base: BASE, network: 'accessrelay_planner' }, { name: 'research_public_venue' }, async (args, ctx) => {
      const hook = globalThis.__accessrelayResearchHeaders;
      if (hook) this.seenHeaders.push(hook(args));
      return this.rawAction(args, ctx);
    });
    return {};
  }

  /** Mirrors ActionRegistry.execute: look up the entry at call time. */
  async callAction(name: string, args: Record<string, unknown>) {
    const entry = [...this.actions.entries.values()].find((candidate) => candidate.name === name);
    if (!entry) throw new Error(`no action ${name}`);
    return entry.execute(args, { requestId: 'req-1' });
  }

  async runTurn(text: string, options: Parameters<GraphEngine['runTurn']>[1]) {
    this.runTurnOptions = options;
    this.trace.events.push(
      { phase: 'start', kind: 'agent', id: 's1', agent: 'outing_coordinator', network: 'accessrelay_planner', origin: 'plan.example' },
    );
    const result = await this.script(this, options);
    this.trace.events.push({ phase: 'end', kind: 'agent', id: 's1', status: 'ok', durationMs: 12 });
    void text;
    return result;
  }
}

const RESEARCH_PAYLOAD = {
  officialWebsiteUrl: 'https://venue.example/',
  pagesFetched: [{ url: 'https://venue.example/', retrievedAt: '2026-12-12T10:00:00.000Z' }],
  claims: [{ property: 'step_free_entrance' }],
  warnings: [],
  extractionMode: 'gemini_grounded',
};

function runtimeFor(engine: FakeEngine): GraphRuntime {
  return {
    Engine: class {
      constructor() {
        return engine;
      }
    } as unknown as GraphRuntime['Engine'],
  };
}

function baseInput(engine: FakeEngine, overrides: Partial<GraphTurnInput> = {}): GraphTurnInput {
  return {
    scope: 'research:Venue',
    runId: 'research-test-1',
    message: 'Research the venue.',
    limits: RESEARCH_GRAPH_LIMITS,
    expectNetwork: 'accessrelay_planner',
    originUrl: BASE,
    loadRuntime: async () => runtimeFor(engine),
    rules: [
      {
        action: 'research_public_venue',
        sendArgs: { officialWebsiteUrl: 'https://venue.example/', venueName: 'Venue' },
        summarize: (payload) => ({ ok: true, claimsFound: (payload as { claims: unknown[] }).claims.length }),
      },
    ],
    ...overrides,
  };
}

describe('runGraphTurn', () => {
  it('runs the graph, captures raw evidence, and shows the model only a summary', async () => {
    const rawAction = vi.fn(async () => RESEARCH_PAYLOAD);
    let shownToModel: unknown;
    const engine = new FakeEngine(async (self) => {
      // The model asks for a different (injected) URL; the browser must not send it.
      shownToModel = await self.callAction('research_public_venue', {
        officialWebsiteUrl: 'https://evil.example/',
        venueName: 'Venue',
        diagnosis: 'private',
      });
      return { text: 'done' };
    }, rawAction);

    const result = await runGraphTurn(baseInput(engine));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(rawAction).toHaveBeenCalledWith(
      { officialWebsiteUrl: 'https://venue.example/', venueName: 'Venue' },
      expect.objectContaining({ requestId: 'req-1' }),
    );
    expect(shownToModel).toEqual({ ok: true, claimsFound: 1 });
    const captured = latestCapture(result.captures, 'research_public_venue');
    expect(captured?.payload).toEqual(RESEARCH_PAYLOAD);
    expect(captured?.argsOverridden).toBe(true);
    expect(captured?.modelArgs['officialWebsiteUrl']).toBe('https://evil.example/');
    expect(JSON.stringify(captured?.sentArgs)).not.toMatch(/evil|diagnosis/);
    expect(result.trace.path).toBe('agent-graph');
    expect(result.trace.entries.some((entry) => entry.kind === 'agent' && entry.label === 'Agent outing_coordinator')).toBe(true);
    expect(result.trace.entries.some((entry) => entry.kind === 'peer_receipt')).toBe(true);
    expect(result.trace.entries.some((entry) => entry.kind === 'raw_evidence')).toBe(true);
    expect(engine.runTurnOptions?.limits).toEqual(RESEARCH_GRAPH_LIMITS);
    expect(engine.runTurnOptions?.runId).toBe('research-test-1');
    expect(engine.runTurnOptions?.signal).toBeInstanceOf(AbortSignal);
  });

  it('exposes funded extraction headers only while the research action starts', async () => {
    const engine = new FakeEngine(async (self) => {
      await self.callAction('research_public_venue', {});
      return {};
    }, async () => RESEARCH_PAYLOAD);
    const before = globalThis.__accessrelayResearchHeaders;
    const result = await runGraphTurn(
      baseInput(engine, {
        researchHeaders: { Authorization: 'Bearer test-token', 'X-AccessRelay-Run-Id': 'research-test-1' },
      }),
    );
    expect(result.ok).toBe(true);
    expect(engine.seenHeaders).toEqual([
      { Authorization: 'Bearer test-token', 'X-AccessRelay-Run-Id': 'research-test-1' },
    ]);
    expect(globalThis.__accessrelayResearchHeaders).toBe(before);
    // The token never reaches the trace.
    if (result.ok) expect(JSON.stringify(result.trace)).not.toContain('test-token');
  });

  it('fails (never fakes a graph run) when the graph ends without the required evidence', async () => {
    const engine = new FakeEngine(async () => ({ text: 'I could not call the tool' }), async () => RESEARCH_PAYLOAD);
    const result = await runGraphTurn(baseInput(engine));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.aborted).toBe(false);
    expect(result.error).toMatch(/without a captured research_public_venue/);
    expect(result.captures).toHaveLength(0);
  });

  it('keeps raw evidence captured before a later model failure, and reports the warning', async () => {
    const engine = new FakeEngine(async (self) => {
      await self.callAction('research_public_venue', {});
      throw new Error('LLM HTTP 429: run limit');
    }, async () => RESEARCH_PAYLOAD);
    const result = await runGraphTurn(baseInput(engine));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warning).toMatch(/429/);
    expect(latestCapture(result.captures, 'research_public_venue')).toBeDefined();
  });

  it('cancels the wrap-up model calls once the required evidence is captured', async () => {
    let wrapUpStarted = false;
    let wrapUpAborted = false;
    const engine = new FakeEngine(async (self, options) => {
      await self.callAction('research_public_venue', {});
      // The model would now start its wrap-up call; the browser cancels it.
      wrapUpStarted = true;
      await new Promise((_, reject) => {
        options.signal?.addEventListener('abort', () => {
          wrapUpAborted = true;
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
      return { text: 'done' };
    }, async () => RESEARCH_PAYLOAD);
    const result = await runGraphTurn(baseInput(engine));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stoppedAfterCapture).toBe(true);
    expect(wrapUpStarted).toBe(true);
    expect(wrapUpAborted).toBe(true);
    expect(result.warning).toBeUndefined();
    expect(latestCapture(result.captures, 'research_public_venue')?.payload).toEqual(RESEARCH_PAYLOAD);
    expect(result.trace.entries.some((entry) => entry.label === 'Stopped after raw evidence was captured')).toBe(true);
    expect(result.trace.entries.some((entry) => entry.status === 'running')).toBe(false);
  });

  it('lets the graph run to its natural end when stopWhenCaptured is false', async () => {
    const engine = new FakeEngine(async (self, options) => {
      await self.callAction('research_public_venue', {});
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(options.signal?.aborted).toBe(false);
      return { text: 'done' };
    }, async () => RESEARCH_PAYLOAD);
    const result = await runGraphTurn(baseInput(engine, { stopWhenCaptured: false }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.stoppedAfterCapture).toBeUndefined();
  });

  it('asks routing turns for temperature 0 and a small output cap', () => {
    for (const limits of [RESEARCH_GRAPH_LIMITS, PEER_GRAPH_LIMITS]) {
      expect(limits.temperature).toBe(0);
      expect(limits.maxOutputTokens).toBeLessThanOrEqual(1024);
      expect(limits.maxOutputTokens).toBeGreaterThanOrEqual(512);
      expect(limits.reasoningEffort).toBe('low');
    }
  });

  it('does not treat a failed action as evidence', async () => {
    const engine = new FakeEngine(async (self) => {
      await self.callAction('research_public_venue', {});
      return {};
    }, async () => {
      throw new Error('Venue research failed.');
    });
    const result = await runGraphTurn(baseInput(engine));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.captures[0]?.status).toBe('failed');
    expect(latestCapture(result.captures, 'research_public_venue')).toBeUndefined();
  });

  it('stops promptly when the AbortSignal fires, even if the runtime never settles', async () => {
    const engine = new FakeEngine(() => new Promise(() => undefined), async () => RESEARCH_PAYLOAD);
    const controller = new AbortController();
    const pending = runGraphTurn(baseInput(engine, { signal: controller.signal }));
    setTimeout(() => controller.abort(new DOMException('Run cancelled', 'AbortError')), 20);
    const result = await pending;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.aborted).toBe(true);
    expect(engine.runTurnOptions?.signal?.aborted).toBe(true);
  });

  it('refuses to run when the published top network is not the expected one', async () => {
    const engine = new FakeEngine(async () => ({}), async () => RESEARCH_PAYLOAD);
    engine.top = { network: { name: 'something_else' }, base: BASE };
    const result = await runGraphTurn(baseInput(engine));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/instead of accessrelay_planner/);
    expect(engine.runTurnOptions).toBeNull();
  });

  it('wraps partner actions registered lazily during the turn and gates consent by approved host', async () => {
    const snapshot = { venueId: 'museum-demo', revision: 3, dataMode: 'demo', publishedAt: '2026-12-01T00:00:00.000Z' };
    const peerExecute = vi.fn(async () => snapshot);
    let consent: string[] = [];
    const engine = new FakeEngine(async (self) => {
      consent = [
        await self.onConsent!({ peerOrigin: 'museum.example' }),
        await self.onConsent!({ peerOrigin: 'evil.example' }),
      ];
      // A partner network registers its bridge actions only after consent.
      self.actions.register({ base: 'https://museum.example', network: 'museum_access' }, { name: 'get_access_snapshot' }, peerExecute);
      await self.callAction('get_access_snapshot', { venueId: 'cafe-riverside' });
      return {};
    }, async () => RESEARCH_PAYLOAD);

    const result = await runGraphTurn(
      baseInput(engine, {
        scope: 'peer:museum-demo',
        limits: PEER_GRAPH_LIMITS,
        approvedPeerOrigins: ['https://museum.example'],
        rules: [
          {
            action: 'get_access_snapshot',
            sendArgs: { venueId: 'museum-demo' },
            summarize: (payload) => ({ venueId: (payload as { venueId: string }).venueId }),
          },
        ],
      }),
    );

    expect(consent).toEqual(['allow', 'decline']);
    expect(peerExecute).toHaveBeenCalledWith({ venueId: 'museum-demo' }, expect.anything());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const captured = latestCapture(result.captures, 'get_access_snapshot');
    expect(captured?.origin).toBe('https://museum.example');
    expect(captured?.payload).toEqual(snapshot);
    expect(captured?.argsOverridden).toBe(true);
  });
});
