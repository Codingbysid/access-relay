import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mapRawPlace } from './places.js';
import { buildServer } from '../server.js';
import type { AppConfig } from '../config.js';

// ---------------------------------------------------------------------------
// Minimal AppConfig fixture (no DB / no real secrets needed for unit tests)
// ---------------------------------------------------------------------------

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    databaseUrl: 'postgresql://test@localhost/test',
    supabaseUrl: 'https://test.supabase.co',
    supabasePublishableKey: 'anon-key',
    supabaseSecretKey: 'secret-key',
    supabaseJwtIssuer: 'https://test.supabase.co/auth/v1',
    supabaseJwtAudience: 'authenticated',
    publicCoordinatorOrigin: 'http://localhost:8080',
    publicMuseumOrigin: 'http://localhost:8081',
    publicCafesOrigin: 'http://localhost:8082',
    publicOriginsBootstrap: false,
    allowTestAuth: false,
    port: 8787,
    host: '127.0.0.1',
    nodeEnv: 'test',
    aiEnabled: false,
    llmRouterBaseUrl: '',
    llmRouterApiKey: '',
    llmAllowedModels: [],
    aiGlobalDailyTokenLimit: 250_000,
    sessionSigningSecret: '',
    inferenceMaxRunsPerSession: 3,
    inferenceMaxConcurrentPerSession: 2,
    inferenceMaxRequestBytes: 64 * 1024,
    inferenceMaxOutputTokens: 2048,
    inferenceDefaultReserveTokens: 4_000,
    inferenceMaxCallsPerRun: 12,
    inferenceMaxTokensPerRun: 12_000,
    demoSessionRateLimitMax: 10,
    demoSessionRateLimitWindowMs: 60_000,
    googlePlacesApiKey: null,
    placesEnabled: true,
    placesDailyLimit: 60,
    placesMonthlyLimit: 800,
    placesIpLimit: 15,
    placesIpWindowMs: 10 * 60 * 1000,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// mapRawPlace unit tests
// ---------------------------------------------------------------------------

describe('mapRawPlace', () => {
  it('returns null for non-object input', () => {
    expect(mapRawPlace(null)).toBeNull();
    expect(mapRawPlace(undefined)).toBeNull();
    expect(mapRawPlace('string')).toBeNull();
    expect(mapRawPlace(42)).toBeNull();
  });

  it('returns null when id is missing', () => {
    expect(mapRawPlace({ displayName: { text: 'Foo' } })).toBeNull();
  });

  it('maps a minimal place with only id', () => {
    const result = mapRawPlace({ id: 'ChIJ123' });
    expect(result).not.toBeNull();
    expect(result?.placeId).toBe('ChIJ123');
    expect(result?.displayName).toBeNull();
    expect(result?.formattedAddress).toBeNull();
    expect(result?.location).toBeNull();
  });

  it('maps a full place response correctly', () => {
    const raw = {
      id: 'ChIJabc',
      displayName: { text: 'The Natural History Museum', languageCode: 'en' },
      formattedAddress: 'Cromwell Rd, London SW7 5BD, UK',
      location: { latitude: 51.4966, longitude: -0.1764 },
      websiteUri: 'https://www.nhm.ac.uk/',
      googleMapsUri: 'https://maps.google.com/?cid=123',
      regularOpeningHours: {
        openNow: true,
        weekdayDescriptions: [
          'Monday: 10:00 AM – 5:50 PM',
          'Tuesday: 10:00 AM – 5:50 PM',
        ],
      },
      utcOffsetMinutes: 60,
      accessibilityOptions: {
        wheelchairAccessibleParking: true,
        wheelchairAccessibleEntrance: true,
        wheelchairAccessibleRestroom: false,
        wheelchairAccessibleSeating: null,
      },
      nationalPhoneNumber: '+44 20 7942 5000',
    };

    const result = mapRawPlace(raw);
    expect(result).not.toBeNull();
    expect(result?.placeId).toBe('ChIJabc');
    expect(result?.displayName).toBe('The Natural History Museum');
    expect(result?.formattedAddress).toBe('Cromwell Rd, London SW7 5BD, UK');
    expect(result?.location).toEqual({ lat: 51.4966, lng: -0.1764 });
    expect(result?.websiteUri).toBe('https://www.nhm.ac.uk/');
    expect(result?.googleMapsUri).toBe('https://maps.google.com/?cid=123');
    expect(result?.regularOpeningHours?.openNow).toBe(true);
    expect(result?.regularOpeningHours?.weekdayDescriptions).toHaveLength(2);
    expect(result?.utcOffsetMinutes).toBe(60);
    expect(result?.accessibilityOptions?.wheelchairAccessibleParking).toBe(true);
    expect(result?.accessibilityOptions?.wheelchairAccessibleRestroom).toBe(false);
    // null in source is not a boolean — should map to null
    expect(result?.accessibilityOptions?.wheelchairAccessibleSeating).toBeNull();
    expect(result?.nationalPhoneNumber).toBe('+44 20 7942 5000');
  });

  it('ignores extra fields gracefully', () => {
    const result = mapRawPlace({ id: 'x', unknownField: 'whatever', nested: { deep: true } });
    expect(result?.placeId).toBe('x');
  });
});

// ---------------------------------------------------------------------------
// HTTP route tests via buildServer (fetch is mocked)
// ---------------------------------------------------------------------------

// We use a stub Db to avoid needing a real database in unit tests.
const quotaCounts = new Map<string, number>();

async function quotaQuery(sql: string, params: unknown[] = []) {
  if (sql.includes('INSERT INTO places_budgets')) {
    const id = String(params[0]);
    if (!quotaCounts.has(id)) quotaCounts.set(id, 0);
    return { rows: [], rowCount: 1 };
  }
  if (sql.includes('UPDATE places_budgets')) {
    const id = String(params[0]);
    const limit = Number(params[1]);
    const current = quotaCounts.get(id) ?? 0;
    if (current >= limit) return { rows: [], rowCount: 0 };
    quotaCounts.set(id, current + 1);
    return { rows: [{ hit_count: current + 1 }], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
}

const quotaClient = { query: quotaQuery, release: () => undefined };
const stubDb = {
  query: quotaQuery,
  connect: async () => quotaClient,
  end: async () => undefined,
} as unknown as import('../db.js').Db;

const MOCK_PLACE = {
  id: 'ChIJmock001',
  displayName: { text: 'Mock Museum', languageCode: 'en' },
  formattedAddress: '1 Mock St, London, UK',
  location: { latitude: 51.5, longitude: -0.1 },
  websiteUri: 'https://mockmuseum.example.com/',
  googleMapsUri: 'https://maps.google.com/?cid=mock001',
  regularOpeningHours: { openNow: true, weekdayDescriptions: ['Monday: 9:00 AM – 5:00 PM'] },
  utcOffsetMinutes: 0,
  accessibilityOptions: {
    wheelchairAccessibleParking: true,
    wheelchairAccessibleEntrance: true,
    wheelchairAccessibleRestroom: null,
    wheelchairAccessibleSeating: null,
  },
  nationalPhoneNumber: '+44 20 0000 0000',
};

describe('POST /api/v1/places/search', () => {
  beforeEach(() => {
    quotaCounts.clear();
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns PROVIDER_NOT_CONFIGURED (503) when googlePlacesApiKey is null', async () => {
    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: null }),
      db: stubDb,
      skipManifestValidation: true,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      body: { query: 'museums in London' },
    });

    expect(response.statusCode).toBe(503);
    const body = JSON.parse(response.body) as { error: { code: string } };
    expect(body.error.code).toBe('PROVIDER_NOT_CONFIGURED');
    // fetch should NOT have been called
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('returns BAD_REQUEST (400) when query is missing', async () => {
    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: 'test-key' }),
      db: stubDb,
      skipManifestValidation: true,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      body: {},
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body) as { error: { code: string } };
    expect(body.error.code).toBe('BAD_REQUEST');
  });

  it('maps successful search response and includes attribution', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ places: [MOCK_PLACE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: 'test-key' }),
      db: stubDb,
      skipManifestValidation: true,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      body: { query: 'museums in London' },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as {
      places: Array<{ placeId: string; displayName: string | null; formattedAddress: string | null }>;
      attribution: { provider: string };
    };
    expect(body.places).toHaveLength(1);
    expect(body.places[0]?.placeId).toBe('ChIJmock001');
    expect(body.places[0]?.displayName).toBe('Mock Museum');
    expect(body.places[0]?.formattedAddress).toBe('1 Mock St, London, UK');
    expect(body.attribution.provider).toBe('Google Places');
  });

  it('returns empty places array when Google returns no results', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: 'test-key' }),
      db: stubDb,
      skipManifestValidation: true,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      body: { query: 'zzzzz no results' },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as { places: unknown[] };
    expect(body.places).toHaveLength(0);
  });
});

describe('POST /api/v1/places/search location context', () => {
  beforeEach(() => {
    quotaCounts.clear();
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function search(body: Record<string, unknown>) {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ places: [MOCK_PLACE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: 'test-key' }),
      db: stubDb,
      skipManifestValidation: true,
    });
    const response = await app.inject({ method: 'POST', url: '/api/v1/places/search', body });
    const sent = vi.mocked(fetch).mock.calls[0]?.[1] as { body?: string } | undefined;
    return { response, sent: sent?.body ? (JSON.parse(sent.body) as Record<string, unknown>) : null };
  }

  it('adds the area to the text query when no coordinates are shared', async () => {
    const { response, sent } = await search({ query: 'cafe', area: 'Indiranagar, Bengaluru' });
    expect(response.statusCode).toBe(200);
    expect(sent?.['textQuery']).toBe('cafe, Indiranagar, Bengaluru');
    expect(sent?.['locationBias']).toBeUndefined();
    expect((JSON.parse(response.body) as { locationContext: { mode: string } }).locationContext.mode).toBe('area_text');
  });

  it('does not repeat an area the query already names', async () => {
    const { sent } = await search({ query: 'Cafe in indiranagar, bengaluru', area: 'Indiranagar, Bengaluru' });
    expect(sent?.['textQuery']).toBe('Cafe in indiranagar, bengaluru');
  });

  it('sends a coarsened locationBias circle when coordinates are shared', async () => {
    const { response, sent } = await search({
      query: 'museum',
      area: 'Using your current location',
      location: { lat: 12.97162, lng: 77.59461 },
    });
    expect(sent?.['textQuery']).toBe('museum');
    expect(sent?.['locationBias']).toEqual({
      circle: { center: { latitude: 12.97, longitude: 77.59 }, radius: 20000 },
    });
    expect((JSON.parse(response.body) as { locationContext: { mode: string } }).locationContext.mode).toBe('coordinates');
  });

  it('clamps the bias radius and rejects invalid coordinates', async () => {
    const clamped = await search({ query: 'museum', location: { lat: 1, lng: 1, radiusMeters: 9_000_000 } });
    expect((clamped.sent?.['locationBias'] as { circle: { radius: number } }).circle.radius).toBe(50000);

    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: 'test-key' }),
      db: stubDb,
      skipManifestValidation: true,
    });
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      body: { query: 'museum', location: { lat: 123, lng: 1 } },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('flags a brand-wide homepage website on mapped places', () => {
    expect(mapRawPlace({ id: 'a', websiteUri: 'https://brand.com/' })?.websiteIsBrandWide).toBe(true);
    expect(mapRawPlace({ id: 'a', websiteUri: 'https://brand.com/stores/indiranagar' })?.websiteIsBrandWide).toBe(false);
  });
});

describe('GET /api/v1/places/:placeId', () => {
  beforeEach(() => {
    quotaCounts.clear();
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns PROVIDER_NOT_CONFIGURED (503) when googlePlacesApiKey is null', async () => {
    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: null }),
      db: stubDb,
      skipManifestValidation: true,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/places/ChIJmock001',
    });

    expect(response.statusCode).toBe(503);
    const body = JSON.parse(response.body) as { error: { code: string } };
    expect(body.error.code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND (404) when Google returns 404', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('', { status: 404 }),
    );

    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: 'test-key' }),
      db: stubDb,
      skipManifestValidation: true,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/places/ChIJdoesnotexist',
    });

    expect(response.statusCode).toBe(404);
    const body = JSON.parse(response.body) as { error: { code: string } };
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('maps successful place details response with placeId + formattedAddress for branch disambiguation', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify(MOCK_PLACE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: 'test-key' }),
      db: stubDb,
      skipManifestValidation: true,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/places/ChIJmock001',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as {
      place: { placeId: string; formattedAddress: string | null };
      attribution: { provider: string };
    };
    // placeId + formattedAddress together distinguish branches
    expect(body.place.placeId).toBe('ChIJmock001');
    expect(body.place.formattedAddress).toBe('1 Mock St, London, UK');
    expect(body.attribution.provider).toBe('Google Places');
  });

  it('sends correct field mask and api key headers to Google', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify(MOCK_PLACE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const app = await buildServer({
      config: makeConfig({ googlePlacesApiKey: 'my-secret-key' }),
      db: stubDb,
      skipManifestValidation: true,
    });

    await app.inject({ method: 'GET', url: '/api/v1/places/ChIJmock001' });

    expect(vi.mocked(fetch)).toHaveBeenCalledOnce();
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('ChIJmock001');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('my-secret-key');
    expect(headers['X-Goog-FieldMask']).toContain('id');
    expect(headers['X-Goog-FieldMask']).toContain('formattedAddress');
    expect(headers['X-Goog-FieldMask']).toContain('accessibilityOptions');
  });
});
