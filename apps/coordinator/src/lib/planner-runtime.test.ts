import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GraphEngine, GraphRuntime } from './agent-graph.js';
import { resetSharedFundedSessionForTests } from './funded.js';
import {
  publicResearchBody,
  researchThroughPlanner,
  summarizeResearchForModel,
} from './planner-runtime.js';
import type { ResearchApiResult } from './research-api.js';

describe('publicResearchBody', () => {
  it('keeps only allowlisted public fields', () => {
    const body = publicResearchBody({
      officialWebsiteUrl: ' https://museum.example/access ',
      venueName: 'City Museum',
      placeId: 'ChIJ1',
      visitDate: '2026-12-11',
      ...({
        requirements: '85 cm wheelchair',
        diagnosis: 'private',
        clearWidthCm: '90',
      } as object),
    } as never);
    expect(body).toEqual({
      officialWebsiteUrl: 'https://museum.example/access',
      venueName: 'City Museum',
      placeId: 'ChIJ1',
      visitDate: '2026-12-11',
    });
    expect(JSON.stringify(body)).not.toMatch(/wheelchair|diagnosis|clearWidth/i);
  });
});

const RESULT: ResearchApiResult = {
  schemaVersion: '1.0',
  officialWebsiteUrl: 'https://venue.example/',
  pagesFetched: [{ url: 'https://venue.example/', retrievedAt: '2026-12-12T10:00:00.000Z' }],
  claims: [],
  contactEmail: null,
  contactPageUrl: null,
  extractionMode: 'heuristic_fallback',
  warnings: [],
};

const INPUT = {
  officialWebsiteUrl: 'https://venue.example/',
  venueName: 'Venue',
  visitDate: '2026-12-14',
};

function mockFundedSession(aiEnabled: boolean) {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/api/v1/demo/session')) {
      return Response.json({
        token: 'funded-token',
        sessionId: 'sess-1',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        maxRuns: 3,
        maxConcurrent: 2,
        inferenceBaseUrl: 'https://api.example/api/v1/inference/v1',
        aiEnabled,
        allowedModels: ['gemini-2.5-flash'],
      });
    }
    throw new Error(`unexpected fetch ${String(input)}`);
  }) as typeof fetch;
}

/** Minimal runtime whose graph either calls the research action or does nothing. */
function fakeRuntime(behaviour: 'calls_tool' | 'no_tool' | 'throws'): GraphRuntime {
  return {
    Engine: class {
      trace = { events: [] as never[] };
      top = { network: { name: 'accessrelay_planner' }, base: 'https://plan.example' };
      onConsent = null;
      onActionConfirm = async () => true;
      actions: GraphEngine['actions'] = {
        entries: new Map(),
        register(scope, definition, execute) {
          const ref = `${scope.base}#${definition.name}`;
          this.entries.set(ref, {
            ref,
            name: definition.name,
            base: scope.base,
            network: scope.network,
            execute: (execute ?? definition.execute)!,
          });
          return ref;
        },
      };
      async loadTop() {
        this.actions.register(
          { base: 'https://plan.example', network: 'accessrelay_planner' },
          { name: 'research_public_venue' },
          async () => RESULT,
        );
      }
      async runTurn() {
        if (behaviour === 'throws') throw new Error('LLM HTTP 429: run limit');
        if (behaviour === 'calls_tool') {
          const entry = [...this.actions.entries.values()][0]!;
          await entry.execute({ officialWebsiteUrl: 'https://other.example/' });
        }
        return { text: 'done' };
      }
    } as unknown as GraphRuntime['Engine'],
  };
}

describe('researchThroughPlanner', () => {
  let storage: Map<string, string>;
  beforeEach(() => {
    resetSharedFundedSessionForTests();
    storage = new Map();
    vi.stubGlobal('window', {
      location: { origin: 'https://plan.example' },
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs the agent graph when funded inference is on, and labels it as such', async () => {
    mockFundedSession(true);
    const direct = vi.fn();
    const out = await researchThroughPlanner(INPUT, undefined, {
      loadRuntime: async () => fakeRuntime('calls_tool'),
      directResearch: direct,
    });
    expect(out.path).toBe('agent-graph');
    expect(out.trace.pathLabel).toBe('Agent graph (browser runtime)');
    expect(out.response).toEqual({ ok: true, result: RESULT });
    expect(out.trace.rawEvidence[0]?.argsOverridden).toBe(true);
    expect(direct).not.toHaveBeenCalled();
  });

  it('falls back explicitly (never disguised) when funded inference is disabled', async () => {
    mockFundedSession(false);
    const direct = vi.fn(async () => ({ ok: true as const, result: RESULT }));
    const loadRuntime = vi.fn();
    const out = await researchThroughPlanner(INPUT, undefined, { loadRuntime, directResearch: direct });
    expect(loadRuntime).not.toHaveBeenCalled();
    expect(out.path).toBe('direct-api-fallback');
    expect(out.trace.pathLabel).toBe('Deterministic direct API call (fallback)');
    expect(out.trace.fallbackReason).toMatch(/disabled/i);
    expect(out.trace.entries.some((entry) => entry.kind === 'agent')).toBe(false);
    expect(direct).toHaveBeenCalledTimes(1);
  });

  it('falls back with the failed graph attempt preserved when the graph errors', async () => {
    mockFundedSession(true);
    const direct = vi.fn(async () => ({ ok: true as const, result: RESULT }));
    const out = await researchThroughPlanner(INPUT, undefined, {
      loadRuntime: async () => fakeRuntime('throws'),
      directResearch: direct,
    });
    expect(out.path).toBe('direct-api-fallback');
    expect(out.trace.fallbackReason).toMatch(/Agent graph failed: LLM HTTP 429/);
    expect(out.trace.attemptedGraph?.path).toBe('agent-graph');
    // The funded run id is shared so the direct call stays inside the same quota run.
    expect(direct).toHaveBeenCalledWith(
      INPUT,
      undefined,
      expect.objectContaining({ token: 'funded-token', runId: out.trace.runId }),
    );
  });

  it('falls back when the graph finishes without calling the research action', async () => {
    mockFundedSession(true);
    const direct = vi.fn(async () => ({ ok: true as const, result: RESULT }));
    const out = await researchThroughPlanner(INPUT, undefined, {
      loadRuntime: async () => fakeRuntime('no_tool'),
      directResearch: direct,
    });
    expect(out.path).toBe('direct-api-fallback');
    expect(out.trace.fallbackReason).toMatch(/without a captured research_public_venue/);
  });

  it('uses BYOK without sending the key to the research API', async () => {
    storage.set('nsweb-byok-tab-key', 'sk-byok-secret');
    globalThis.fetch = vi.fn(async () => {
      throw new Error('no network expected');
    }) as typeof fetch;
    const direct = vi.fn(async () => ({ ok: true as const, result: RESULT }));
    const out = await researchThroughPlanner(INPUT, undefined, {
      loadRuntime: async () => fakeRuntime('throws'),
      directResearch: direct,
    });
    expect(out.path).toBe('direct-api-fallback');
    expect(direct).toHaveBeenCalledWith(INPUT, undefined, null);
    expect(JSON.stringify(out.trace)).not.toContain('sk-byok-secret');
  });

  it('shows the model counts only, never the extracted quotes', () => {
    const withQuote = {
      ...RESULT,
      claims: [{ property: 'step_free_entrance', supportingQuote: 'The main entrance is step-free' }],
    };
    const summary = JSON.stringify(summarizeResearchForModel(withQuote));
    expect(summary).toContain('"claimsFound":1');
    expect(summary).not.toContain('step-free');
  });
});

describe('blocked venue websites', () => {
  const blocked: ResearchApiResult = {
    schemaVersion: '1.0',
    officialWebsiteUrl: 'https://www.britishmuseum.org/visit/accessibility-museum',
    pagesFetched: [],
    claims: [],
    contactEmail: null,
    contactPageUrl: null,
    extractionMode: 'none',
    warnings: ['This website blocks automated access checks (HTTP 403). Open the official website directly or ask venue staff in Step 5.'],
    emailDomainMatchesWebsite: null,
    fetchStatus: 'blocked_by_site',
    retrievedAt: '2026-12-14T10:00:00.000Z',
  };

  it('is a valid research result and the model is told it was blocked, not that nothing was found', () => {
    expect(summarizeResearchForModel(blocked)).toMatchObject({
      ok: true,
      claimsFound: 0,
      pagesRead: 0,
      fetchStatus: 'blocked_by_site',
    });
  });

  it('flows through researchThroughPlanner as a successful structured response (no exception path)', async () => {
    const direct = vi.fn(async () => ({ ok: true as const, result: blocked }));
    // No inference available -> the labelled direct-API path is used.
    const out = await researchThroughPlanner(
      { officialWebsiteUrl: blocked.officialWebsiteUrl, venueName: 'British Museum' },
      undefined,
      { directResearch: direct as never },
    );
    expect(out.response).toEqual({ ok: true, result: blocked });
  });
});

