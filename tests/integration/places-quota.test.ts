import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../apps/api/src/config.js';
import { createPool, type Db } from '../../apps/api/src/db.js';
import { buildServer } from '../../apps/api/src/server.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL?.trim() ||
  'postgresql://accessrelay@127.0.0.1:5432/accessrelay_test';

const FIXED_NOW = new Date('2026-12-11T12:00:00.000Z');

describe('Places quota (real PostgreSQL)', () => {
  let db: Db;
  let app: FastifyInstance;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    process.env.ALLOW_TEST_AUTH = 'true';
    process.env.SESSION_SIGNING_SECRET = 'integration-session-signing-secret-32b';
    process.env.GOOGLE_PLACES_API_KEY = 'test-places-key';
    process.env.PLACES_ENABLED = 'true';
    db = createPool(TEST_DATABASE_URL);
    await db.query('DROP TABLE IF EXISTS places_budgets CASCADE');
    await db.query('DELETE FROM schema_migrations WHERE id = $1', ['003_places_budgets.sql']);
    const { spawnSync } = await import('node:child_process');
    const migrated = spawnSync('pnpm', ['--filter', '@accessrelay/api', 'db:migrate'], {
      cwd: process.cwd(),
      env: process.env,
      encoding: 'utf8',
    });
    if (migrated.status !== 0) {
      throw new Error(migrated.stderr || migrated.stdout || 'migrate failed');
    }

    const config = loadConfig();
    app = await buildServer({
      config: {
        ...config,
        googlePlacesApiKey: 'test-places-key',
        placesEnabled: true,
        placesDailyLimit: 1,
        placesMonthlyLimit: 2,
        placesIpLimit: 15,
        placesIpWindowMs: 10 * 60 * 1000,
        allowTestAuth: true,
      },
      db,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
    });
    await app.ready();
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    await app.close();
    await db.end();
  });

  it('returns 429 PLACES_QUOTA_EXCEEDED after the daily cap and does not call Google again', async () => {
    await db.query('DELETE FROM places_budgets');
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ places: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      payload: { query: 'quota museum one' },
    });
    expect(first.statusCode).toBe(200);

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      payload: { query: 'quota museum two' },
    });
    expect(second.statusCode).toBe(429);
    expect(second.json().error.code).toBe('PLACES_QUOTA_EXCEEDED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    globalThis.fetch = originalFetch;
  });

  it('returns 429 when the monthly cap is reached even if the daily cap is higher', async () => {
    await db.query('DELETE FROM places_budgets');
    const config = loadConfig();
    const monthly = await buildServer({
      config: {
        ...config,
        googlePlacesApiKey: 'test-places-key',
        placesEnabled: true,
        placesDailyLimit: 10,
        placesMonthlyLimit: 1,
        placesIpLimit: 15,
      },
      db,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
    });
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ places: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;
    const first = await monthly.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      payload: { query: 'monthly one' },
    });
    const second = await monthly.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      payload: { query: 'monthly two' },
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(429);
    expect(second.json().error.code).toBe('PLACES_QUOTA_EXCEEDED');
    await monthly.close();
    globalThis.fetch = originalFetch;
  });

  it('returns 503 PLACES_DISABLED without calling Google', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const config = loadConfig();
    const disabled = await buildServer({
      config: { ...config, googlePlacesApiKey: 'test-places-key', placesEnabled: false },
      db,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
    });
    const response = await disabled.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      payload: { query: 'disabled' },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('PLACES_DISABLED');
    expect(fetchMock).not.toHaveBeenCalled();
    await disabled.close();
    globalThis.fetch = originalFetch;
  });

  it('fails closed with 503 when the quota store errors', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const broken = {
      query: async () => {
        throw new Error('db down');
      },
      connect: async () => {
        throw new Error('db down');
      },
      end: async () => undefined,
    } as unknown as Db;
    const config = loadConfig();
    const server = await buildServer({
      config: {
        ...config,
        googlePlacesApiKey: 'test-places-key',
        placesEnabled: true,
        placesDailyLimit: 60,
        placesMonthlyLimit: 800,
      },
      db: broken,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
    });
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/places/search',
      payload: { query: 'db failure' },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(fetchMock).not.toHaveBeenCalled();
    await server.close();
    globalThis.fetch = originalFetch;
  });
});
