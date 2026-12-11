import { mintFundedSession } from './funded.js';
import { researchVenueFacts, type ResearchResponse } from './research-api.js';

export const PUBLIC_RESEARCH_FIELDS = ['placeId', 'venueName', 'officialWebsiteUrl', 'visitDate'] as const;

export type PublicResearchInput = {
  placeId?: string;
  venueName?: string;
  officialWebsiteUrl: string;
  visitDate?: string;
};

export type ResearchPath = 'agent-runtime' | 'deterministic-fallback';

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

export async function agentRuntimeAvailable(signal?: AbortSignal): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const tabKey =
      window.sessionStorage.getItem('nsweb-byok-tab-key') ||
      window.sessionStorage.getItem('nsweb-byok-key');
    if (tabKey) return true;
  } catch {
    // Storage can be blocked; fall through to the funded session probe.
  }
  try {
    const session = await mintFundedSession(signal);
    return session.aiEnabled === true;
  } catch {
    return false;
  }
}

type RuntimeAction = {
  ref: string;
  name: string;
  execute: (args: Record<string, string>, ctx?: { signal?: AbortSignal }) => Promise<unknown>;
};

type PlannerEngine = {
  loadTop: () => Promise<unknown>;
  top: { network: { name: string }; base: string };
  actions: {
    catalog: (scope: { base: string; network: string }) => Array<{ ref: string; name: string }>;
    entries: Map<string, RuntimeAction>;
  };
};

/**
 * When funded inference or BYOK is active, load the published accessrelay_planner
 * network and execute its research_public_venue action. Otherwise call the
 * research API directly and label that path as the deterministic fallback.
 */
export async function researchThroughPlanner(
  input: PublicResearchInput,
  signal?: AbortSignal,
): Promise<{ path: ResearchPath; response: ResearchResponse }> {
  const available = await agentRuntimeAvailable(signal);
  if (!available) {
    return {
      path: 'deterministic-fallback',
      response: await researchVenueFacts(input, signal),
    };
  }
  try {
    const response = await executeResearchAction(input, signal);
    return { path: 'agent-runtime', response };
  } catch {
    return {
      path: 'deterministic-fallback',
      response: await researchVenueFacts(input, signal),
    };
  }
}

async function executeResearchAction(
  input: PublicResearchInput,
  signal?: AbortSignal,
): Promise<ResearchResponse> {
  const runtimeSpecifier = '/runtime/engine.js';
  const runtime = (await import(/* @vite-ignore */ runtimeSpecifier)) as {
    Engine: new (options: { originUrl: string }) => PlannerEngine;
  };
  const engine = new runtime.Engine({ originUrl: window.location.origin });
  await engine.loadTop();
  if (engine.top.network.name !== 'accessrelay_planner') {
    throw new Error(`Loaded ${engine.top.network.name} instead of accessrelay_planner.`);
  }
  const listed = engine.actions.catalog({
    base: engine.top.base,
    network: engine.top.network.name,
  });
  const match = listed.find((action) => action.name === 'research_public_venue');
  if (!match) throw new Error('research_public_venue is not registered on accessrelay_planner.');
  const entry = engine.actions.entries.get(match.ref);
  if (!entry) throw new Error('research_public_venue entry is missing.');
  const raw = await entry.execute(publicResearchBody(input), { signal });
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Planner action returned an empty result.', code: 'INVALID_RESPONSE' };
  }
  return { ok: true, result: raw as ResearchResponse extends { ok: true; result: infer R } ? R : never };
}
