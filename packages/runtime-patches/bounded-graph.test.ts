import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Exercises AccessRelay patch 0004 (bounded, abortable graph turns) against the
 * runtime that `pnpm agents:build` actually produces. The generated runtime is
 * not committed, so these tests skip until it has been built.
 */
const runtimeDir = resolve(__dirname, '../../apps/coordinator/public/runtime');
const built = existsSync(resolve(runtimeDir, 'runner.js')) && existsSync(resolve(runtimeDir, 'engine.js'));

type Composition = {
  deadline: number;
  signal?: AbortSignal | null;
  modelCalls?: number;
  maxModelCalls?: number;
  agentCalls: number;
  maxAgentCalls: number;
  remoteCalls: number;
  maxRemoteCalls: number;
  maxCallsPerPeer: number;
  peerCalls: Map<string, number>;
};

function composition(overrides: Partial<Composition> = {}): Composition {
  return {
    deadline: Date.now() + 60_000,
    signal: null,
    modelCalls: 0,
    maxModelCalls: 3,
    agentCalls: 0,
    maxAgentCalls: 2,
    remoteCalls: 0,
    maxRemoteCalls: 1,
    maxCallsPerPeer: 1,
    peerCalls: new Map(),
    ...overrides,
  };
}

describe.skipIf(!built)('patch 0004 on the built runtime', () => {
  it('enforces the strict model-call limit', async () => {
    const { consumeModelBudget } = await import(/* @vite-ignore */ resolve(runtimeDir, 'runner.js'));
    const budget = composition();
    expect(consumeModelBudget(budget)).toBeNull();
    expect(consumeModelBudget(budget)).toBeNull();
    expect(consumeModelBudget(budget)).toBeNull();
    expect(consumeModelBudget(budget)).toMatch(/limit of 3 model calls/);
    expect(budget.modelCalls).toBe(3);
  });

  it('stops model, agent and partner calls once the run is aborted', async () => {
    const { consumeModelBudget, consumeAgentBudget, consumeRemoteBudget } = await import(
      /* @vite-ignore */ resolve(runtimeDir, 'runner.js')
    );
    const controller = new AbortController();
    const budget = composition({ signal: controller.signal });
    expect(consumeAgentBudget(budget)).toBeNull();
    controller.abort();
    expect(consumeModelBudget(budget)).toBe('the run was cancelled');
    expect(consumeAgentBudget(budget)).toBe('the run was cancelled');
    expect(consumeRemoteBudget(budget, 'https://museum.example::museum_access')).toBe('the run was cancelled');
  });

  it('honours the deadline and the agent and partner limits', async () => {
    const { consumeModelBudget, consumeAgentBudget, consumeRemoteBudget } = await import(
      /* @vite-ignore */ resolve(runtimeDir, 'runner.js')
    );
    expect(consumeModelBudget(composition({ deadline: Date.now() - 1 }))).toMatch(/deadline/);
    const agents = composition({ maxAgentCalls: 1 });
    expect(consumeAgentBudget(agents)).toBeNull();
    expect(consumeAgentBudget(agents)).toMatch(/limit of 1 agent/);
    const remotes = composition({ maxRemoteCalls: 0 });
    expect(consumeRemoteBudget(remotes, 'x::y')).toMatch(/limit of 0 third-party/);
  });

  it('threads the run id and signal through the engine and LLM client sources', async () => {
    const engine = await readFile(resolve(runtimeDir, 'engine.js'), 'utf8');
    const llm = await readFile(resolve(runtimeDir, 'llm.js'), 'utf8');
    const runner = await readFile(resolve(runtimeDir, 'runner.js'), 'utf8');
    expect(engine).toContain('async runTurn(userText, { slyData, interaction, _streamToken, _turnControl, signal, limits, runId } = {})');
    expect(engine).toContain('signal: signal || null');
    expect(engine).toContain('maxModelCalls: Number.isFinite(limits?.maxModelCalls)');
    expect(engine).toContain('runIdProvider: () => this.activeRunId');
    // The run id header is gated to the AccessRelay funded gateway only.
    expect(llm).toContain('if (!this.publisherFunded || !this.isFundedInferenceBase() || !this.runIdProvider) return {};');
    expect(llm).toContain('...this.runIdHeader(),');
    expect(runner).toContain('signal: mergeAbortSignals(signal, ctx.composition?.signal)');
  });

  it('sends X-AccessRelay-Run-Id only to the funded inference base', async () => {
    const { LlmClient } = await import(/* @vite-ignore */ resolve(runtimeDir, 'llm.js'));
    const funded = new LlmClient({
      baseUrl: 'https://api.example/api/v1/inference/v1',
      publisherFunded: true,
      runIdProvider: () => 'research-abc',
      fundedSessionFetcher: async () => 'tok',
    });
    expect(funded.runIdHeader()).toEqual({ 'X-AccessRelay-Run-Id': 'research-abc' });

    const peer = new LlmClient({
      baseUrl: 'https://openrouter.ai/api/v1',
      publisherFunded: false,
      apiKey: 'k',
      runIdProvider: () => 'research-abc',
    });
    expect(peer.runIdHeader()).toEqual({});

    const unsafe = new LlmClient({
      baseUrl: 'https://api.example/api/v1/inference/v1',
      publisherFunded: true,
      runIdProvider: () => 'bad id with spaces\nand newline',
    });
    expect(unsafe.runIdHeader()).toEqual({});
  });

  it('sends temperature and max_tokens for routing turns to the funded gateway only', async () => {
    const { LlmClient } = await import(/* @vite-ignore */ resolve(runtimeDir, 'llm.js'));
    const bodies: Array<Record<string, unknown>> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response('refused', { status: 500 });
    }) as typeof fetch;
    try {
      const funded = new LlmClient({
        baseUrl: 'https://api.example/api/v1/inference/v1',
        publisherFunded: true,
        fundedSessionFetcher: async () => 'tok',
      });
      await funded
        .chat({
          model: 'gemini-3.8-flash',
          messages: [{ role: 'user', content: 'x' }],
          tools: [],
          llmOptions: { temperature: 0, max_tokens: 1024, reasoning_effort: 'low' },
        })
        .catch(() => undefined);
      const byok = new LlmClient({
        baseUrl: 'https://openrouter.ai/api/v1',
        publisherFunded: false,
        apiKey: 'k',
      });
      await byok
        .chat({
          model: 'openai/gpt-4o-mini',
          messages: [{ role: 'user', content: 'x' }],
          tools: [],
          llmOptions: { temperature: 0, max_tokens: 1024, reasoning_effort: 'low' },
        })
        .catch(() => undefined);
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ temperature: 0, max_tokens: 1024, reasoning_effort: 'low' });
    expect(bodies[1]).not.toHaveProperty('temperature');
    expect(bodies[1]).not.toHaveProperty('max_tokens');
    expect(bodies[1]).not.toHaveProperty('reasoning_effort');
  });
});
