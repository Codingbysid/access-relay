import { describe, expect, it } from 'vitest';
import {
  buildExecutionTrace,
  entriesFromBusEvents,
  labelForStoredPath,
  summarizeTraces,
  traceShowsGraphExecution,
  type BusEvent,
} from './agent-trace.js';

const EVENTS: BusEvent[] = [
  { phase: 'start', kind: 'run', id: 's0', origin: 'plan.example', input: 'private prompt text' },
  { phase: 'start', kind: 'agent', id: 's1', parent: 's0', agent: 'outing_coordinator', network: 'accessrelay_planner', origin: 'plan.example' },
  { phase: 'start', kind: 'model_call', id: 's2', parent: 's1', model: 'gemini-2.5-flash', routerHost: 'api.example', toolNames: ['venue_researcher'], keySource: 'none: paid for by this site' },
  { phase: 'end', kind: 'model_call', id: 's2', status: 'ok', durationMs: 310.4, finishReason: 'tool_calls', toolCalls: ['venue_researcher'], usage: { total_tokens: 812 } },
  { phase: 'start', kind: 'tool', id: 's3', parent: 's1', tool: 'venue_researcher', toolKind: 'agent', args: { request: 'museum-demo 2026-12-14', apiKey: 'sk-should-not-appear' } },
  { phase: 'start', kind: 'agent', id: 's4', parent: 's3', agent: 'venue_researcher', network: 'accessrelay_planner' },
  { phase: 'start', kind: 'remote_fetch', id: 's5', parent: 's4', peerOrigin: 'museum.example' },
  { phase: 'end', kind: 'remote_fetch', id: 's5', status: 'ok', network: 'museum_access', brand: 'Museum' },
  { phase: 'start', kind: 'remote_call', id: 's6', parent: 's4', peerOrigin: 'museum.example', network: 'museum_access', method: 'fetch-and-run-locally' },
  { phase: 'end', kind: 'remote_call', id: 's6', status: 'ok', responsePreview: 'Revision 4 published' },
  { phase: 'note', kind: 'composition_limit', parent: 's4', reason: 'the per-query limit of 1 third-party calls was reached' },
  { phase: 'end', kind: 'tool', id: 's3', status: 'ok', resultPreview: 'ok' },
  { phase: 'end', kind: 'agent', id: 's4', status: 'ok' },
  { phase: 'end', kind: 'agent', id: 's1', status: 'ok', durationMs: 900 },
];

describe('entriesFromBusEvents', () => {
  const entries = entriesFromBusEvents(EVENTS);

  it('lists agent nodes, model calls, tools, peer fetches and limits in start order', () => {
    expect(entries.map((entry) => entry.kind)).toEqual([
      'agent', // run
      'agent',
      'model_call',
      'tool',
      'agent',
      'peer_fetch',
      'peer_call',
      'limit',
    ]);
    expect(entries.map((entry) => entry.label).filter((label) => label.startsWith('Agent '))).toEqual([
      'Agent outing_coordinator',
      'Agent venue_researcher',
    ]);
  });

  it('records nesting depth, status, duration and tokens', () => {
    const model = entries.find((entry) => entry.kind === 'model_call');
    expect(model?.status).toBe('ok');
    expect(model?.durationMs).toBe(310);
    expect(model?.detail?.['totalTokens']).toBe(812);
    expect(model?.detail?.['toolCalls']).toEqual(['venue_researcher']);
    const inner = entries.find((entry) => entry.label === 'Agent venue_researcher');
    expect(inner?.depth).toBeGreaterThan(entries.find((entry) => entry.label === 'Agent outing_coordinator')!.depth);
  });

  it('never copies prompts, keys or other non-whitelisted fields', () => {
    const serialized = JSON.stringify(entries);
    expect(serialized).not.toContain('private prompt text');
    expect(serialized).not.toContain('sk-should-not-appear');
  });
});

describe('buildExecutionTrace', () => {
  it('marks a graph trace as real only when agents and tools ran', () => {
    const graph = buildExecutionTrace({
      runId: 'r1',
      scope: 'research:Venue',
      path: 'agent-graph',
      startedAt: 'a',
      finishedAt: 'b',
      busEvents: EVENTS,
    });
    expect(traceShowsGraphExecution(graph)).toBe(true);

    const direct = buildExecutionTrace({
      runId: 'r2',
      scope: 'research:Venue',
      path: 'direct-api-fallback',
      fallbackReason: 'Funded inference is disabled.',
      startedAt: 'a',
      finishedAt: 'b',
      busEvents: EVENTS,
    });
    expect(traceShowsGraphExecution(direct)).toBe(false);
    expect(direct.pathLabel).toBe('Deterministic direct API call (fallback)');
  });

  it('summarizes graph runs separately from fallbacks', () => {
    const make = (path: 'agent-graph' | 'direct-bridge-fallback') =>
      buildExecutionTrace({ runId: path, scope: 's', path, startedAt: 'a', finishedAt: 'b' });
    expect(summarizeTraces([])).toBe('No agent runs yet.');
    expect(summarizeTraces([make('agent-graph'), make('direct-bridge-fallback')])).toBe(
      '1 agent graph run · 1 deterministic fallback',
    );
  });

  it('relabels paths saved by earlier versions without claiming graph execution', () => {
    expect(labelForStoredPath('agent-runtime')).toMatch(/saved before agent-graph/);
    expect(labelForStoredPath('deterministic-fallback')).toBe('Deterministic direct API call (fallback)');
    expect(labelForStoredPath('direct-bridge-fallback')).toBe('Deterministic direct bridge (fallback)');
  });
});
