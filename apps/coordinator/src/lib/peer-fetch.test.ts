import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequirementProfile } from '@accessrelay/contracts';
import {
  assertPayloadWithinBounds,
  loadStopsViaPeerBridge,
  resolveSameOriginUrl,
  selectNetworkByName,
} from './peer-fetch.js';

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

  it('selects the requested network by name when it is not networks[0]', async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://cafes.example/agent-manifest.json') {
        return Response.json({
          brand: 'Cafés',
          networks: [
            { name: 'other_network', hocon: './other.network.json' },
            { name: 'cafe_access', hocon: './cafe_access.network.json' },
          ],
          actions: { bridge: '/bridge/action-bridge.html' },
        });
      }
      if (url === 'https://cafes.example/cafe_access.network.json') {
        return Response.json({ ok: true });
      }
      if (url === 'https://cafes.example/other.network.json') {
        throw new Error('Must not fetch networks[0] when a named match exists');
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    // Fail at bridge connect — we only assert network selection here.
    const handle = loadStopsViaPeerBridge({
      stops: [
        {
          stopId: 'stop-cafe',
          label: 'Café',
          venueId: 'cafe-riverside',
          destinationOrigin: 'https://cafes.example',
          networkName: 'cafe_access',
        },
      ],
      visitDate: '2026-12-08',
      profile: TEST_PROFILE,
      evaluationTime: '2026-12-08T10:00:00.000Z',
      promptConsent: async () => true,
      onEvent: () => undefined,
    });

    await expect(handle.done).rejects.toThrow();
    const fetchedUrls = fetchSpy.mock.calls.map((call) => String(call[0]));
    expect(fetchedUrls).toContain('https://cafes.example/cafe_access.network.json');
    expect(fetchedUrls).not.toContain('https://cafes.example/other.network.json');
  });

  it('rejects a snapshot whose venueId does not match the requested stop', async () => {
    const { ActionBridgeClient } = await import('./action-bridge.js');
    const connect = vi.spyOn(ActionBridgeClient.prototype, 'connect').mockResolvedValue(undefined);
    const dispose = vi.spyOn(ActionBridgeClient.prototype, 'dispose').mockImplementation(() => undefined);
    const request = vi.spyOn(ActionBridgeClient.prototype, 'request').mockImplementation(async (method) => {
      if (method === 'catalog') return [{ name: 'get_access_snapshot' }];
      return {
        schemaVersion: '1.0',
        venueId: 'wrong-venue',
        revision: 1,
        publishedAt: '2026-12-08T09:00:00.000Z',
        dataMode: 'demo',
        timeZone: 'UTC',
        pathInventoryComplete: true,
        nodes: [
          { id: 'ent-main', kind: 'entrance' },
          { id: 'gal-1', kind: 'gallery' },
        ],
        segments: [{ id: 'seg-main', from: 'ent-main', to: 'gal-1', factIds: ['w-seg-main', 's-seg-main'] }],
        paths: [{ id: 'p-main', from: 'ent-main', to: 'gal-1', segmentIds: ['seg-main'], factIds: [] }],
        facts: [
          {
            id: 'w-seg-main',
            subjectId: 'seg-main',
            property: 'clear_width_cm',
            value: 90,
            unit: 'cm',
            state: 'known',
            basis: 'demo',
            source: { url: 'https://museum.example/access', label: 'Demo', publisherRole: 'operator' },
            observedAt: '2026-12-08T09:00:00.000Z',
            validUntil: '2026-12-31T00:00:00.000Z',
          },
          {
            id: 's-seg-main',
            subjectId: 'seg-main',
            property: 'step_free',
            value: true,
            state: 'known',
            basis: 'demo',
            source: { url: 'https://museum.example/access', label: 'Demo', publisherRole: 'operator' },
            observedAt: '2026-12-08T09:00:00.000Z',
            validUntil: '2026-12-31T00:00:00.000Z',
          },
        ],
        visitOptions: [
          {
            id: 'opt-main',
            label: 'Main visit',
            requiredPathIds: ['p-main'],
            opensAt: '09:00',
            closesAt: '17:00',
          },
        ],
      };
    });

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://museum.example/agent-manifest.json') {
        return Response.json({
          brand: 'Museum',
          networks: [{ name: 'museum_access', hocon: './museum_access.network.json' }],
          actions: { bridge: '/bridge/action-bridge.html' },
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

    await expect(handle.done).rejects.toThrow(/venueId mismatch/i);
    connect.mockRestore();
    dispose.mockRestore();
    request.mockRestore();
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

describe('selectNetworkByName', () => {
  it('returns the exact named network, not networks[0]', () => {
    const selected = selectNetworkByName(
      [
        { name: 'alpha', hocon: './a.json' },
        { name: 'cafe_access', hocon: './cafe.json' },
      ],
      'cafe_access',
    );
    expect(selected).toEqual({ name: 'cafe_access', hocon: './cafe.json' });
  });

  it('returns null when the name is missing', () => {
    expect(selectNetworkByName([{ name: 'alpha' }], 'missing')).toBeNull();
    expect(selectNetworkByName(undefined, 'cafe_access')).toBeNull();
  });
});

describe('assertPayloadWithinBounds', () => {
  it('rejects oversized payloads', () => {
    expect(() => assertPayloadWithinBounds({ blob: 'x'.repeat(10) }, 5)).toThrow(/size bound/i);
  });

  it('accepts small payloads', () => {
    expect(() => assertPayloadWithinBounds({ ok: true }, 1000)).not.toThrow();
  });
});
