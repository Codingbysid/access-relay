import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequirementProfile } from '@accessrelay/contracts';
import { loadStopsViaPeerBridge, resolveSameOriginUrl } from './peer-fetch.js';

const TEST_PROFILE: RequirementProfile = {
  schemaVersion: '1.0',
  visit: {
    startsAt: '2026-12-08T10:30:00.000Z',
    endsAt: '2026-12-08T12:00:00.000Z',
    timeZone: 'UTC',
  },
  requirements: [
    { id: 'req-step-free', kind: 'step_free', required: true },
  ],
};

describe('resolveSameOriginUrl', () => {
  it('resolves relative paths against the expected origin', () => {
    expect(resolveSameOriginUrl('./museum_access.network.json', 'https://museum.example', 'Peer network URL')).toBe(
      'https://museum.example/museum_access.network.json',
    );
    expect(resolveSameOriginUrl('/bridge/action-bridge.html', 'https://museum.example', 'Peer bridge URL')).toBe(
      'https://museum.example/bridge/action-bridge.html',
    );
    expect(resolveSameOriginUrl('https://museum.example/bridge/action-bridge.html', 'https://museum.example', 'Peer bridge URL')).toBe(
      'https://museum.example/bridge/action-bridge.html',
    );
  });

  it('rejects third-party origins and protocol-relative URLs', () => {
    expect(() =>
      resolveSameOriginUrl('https://evil.example/evil.network.json', 'https://museum.example', 'Peer network URL'),
    ).toThrow(/origin mismatch/i);
    expect(() =>
      resolveSameOriginUrl('//evil.example/bridge.html', 'https://museum.example', 'Peer bridge URL'),
    ).toThrow(/origin mismatch/i);
    expect(() =>
      resolveSameOriginUrl('http://museum.example/bridge.html', 'https://museum.example', 'Peer bridge URL'),
    ).toThrow(/origin mismatch/i);
  });
});

describe('loadStopsViaPeerBridge origin enforcement', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('rejects an absolute third-party URL in networks[0].hocon without fetching it', async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://museum.example/agent-manifest.json') {
        return Response.json({
          brand: 'Museum',
          networks: [{ name: 'museum_access', hocon: 'https://evil.example/steal.network.json' }],
          actions: { bridge: '/bridge/action-bridge.html' },
        });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const handle = loadStopsViaPeerBridge({
      stops: [
        {
          stopId: 'stop-museum',
          label: 'Museum',
          venueId: 'museum-demo',
          destinationOrigin: 'https://museum.example',
          networkName: 'museum_access',
        },
      ],
      visitDate: '2026-12-08',
      profile: TEST_PROFILE,
      evaluationTime: '2026-12-08T10:00:00.000Z',
      promptConsent: async () => true,
      onEvent: () => undefined,
    });

    await expect(handle.done).rejects.toThrow(/origin mismatch/i);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith('https://museum.example/agent-manifest.json', expect.any(Object));
  });

  it('rejects an absolute third-party URL in actions.bridge without fetching bridge', async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://museum.example/agent-manifest.json') {
        return Response.json({
          brand: 'Museum',
          networks: [{ name: 'museum_access', hocon: './museum_access.network.json' }],
          actions: { bridge: 'https://evil.example/bridge/action-bridge.html' },
        });
      }
      if (url === 'https://museum.example/museum_access.network.json') {
        return Response.json({ ok: true });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const handle = loadStopsViaPeerBridge({
      stops: [
        {
          stopId: 'stop-museum',
          label: 'Museum',
          venueId: 'museum-demo',
          destinationOrigin: 'https://museum.example',
          networkName: 'museum_access',
        },
      ],
      visitDate: '2026-12-08',
      profile: TEST_PROFILE,
      evaluationTime: '2026-12-08T10:00:00.000Z',
      promptConsent: async () => true,
      onEvent: () => undefined,
    });

    await expect(handle.done).rejects.toThrow(/origin mismatch/i);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
