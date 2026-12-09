import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../apps/api/src/config.js';
import { createPool, type Db } from '../../apps/api/src/db.js';
import { buildServer } from '../../apps/api/src/server.js';
import { draftEtag } from '../../apps/api/src/http/etags.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL?.trim() ||
  'postgresql://accessrelay@127.0.0.1:5432/accessrelay_test';

const MUSEUM_SUBJECT = 'test-museum-publisher';
const CAFE_SUBJECT = 'test-cafe-publisher';
const FIXED_NOW = new Date('2026-12-08T10:00:00.000Z');

describe('API integration (real PostgreSQL)', () => {
  let db: Db;
  let app: FastifyInstance;
  let museumOrigin: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    process.env.ALLOW_TEST_AUTH = 'true';
    process.env.SEED_ALLOW_OVERWRITE = 'true';
    process.env.SEED_TIME = FIXED_NOW.toISOString();
    process.env.SEED_MUSEUM_SUBJECT = MUSEUM_SUBJECT;
    process.env.SEED_CAFE_SUBJECT = CAFE_SUBJECT;

    db = createPool(TEST_DATABASE_URL);
    await resetSchema(db);
    await runMigrate();
    await runSeed();

    const config = loadConfig();
    museumOrigin = config.publicMuseumOrigin;
    app = await buildServer({
      config: { ...config, allowTestAuth: true, databaseUrl: TEST_DATABASE_URL },
      db,
      now: () => FIXED_NOW,
    });
    await app.ready();
  });

  beforeEach(async () => {
    await resetSchema(db);
    await runMigrate();
    await runSeed();
  });

  afterAll(async () => {
    await app.close();
    await db.end();
  });

  it('serves a public snapshot without staff fields', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/venues/museum-demo/snapshot' });
    expect(response.statusCode).toBe(200);
    expect(response.headers.etag).toBe('"venue-museum-demo-revision-1"');
    const body = response.json();
    expect(body.venueId).toBe('museum-demo');
    expect(body.revision).toBe(1);
    expect(body).not.toHaveProperty('updated_by');
    expect(body).not.toHaveProperty('published_by');
    expect(body).not.toHaveProperty('auth_subject');
    expect(JSON.stringify(body)).not.toContain(MUSEUM_SUBJECT);
    expect(JSON.stringify(body)).not.toContain('seed-museum');
  });

  it('returns 304 when If-None-Match matches the current ETag', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/venues/museum-demo/snapshot',
      headers: { 'if-none-match': '"venue-museum-demo-revision-1"' },
    });
    expect(response.statusCode).toBe(304);
  });

  it('rejects staff routes without a bearer token', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/admin/me/venues' });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHORIZED');
  });

  it('rejects the project secret key as a staff session', async () => {
    const config = loadConfig();
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/me/venues',
      headers: { authorization: `Bearer ${config.supabaseSecretKey}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('lists only venues the staff member belongs to', async () => {
    const museum = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/me/venues',
      headers: auth(MUSEUM_SUBJECT),
    });
    expect(museum.statusCode).toBe(200);
    expect(museum.json().venues.map((v: { venueId: string }) => v.venueId)).toEqual(['museum-demo']);

    const cafe = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/me/venues',
      headers: auth(CAFE_SUBJECT),
    });
    expect(cafe.json().venues.map((v: { venueId: string }) => v.venueId).sort()).toEqual([
      'cafe-market',
      'cafe-riverside',
    ]);
  });

  it('blocks a café operator from museum drafts', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/venues/museum-demo/draft',
      headers: auth(CAFE_SUBJECT),
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('FORBIDDEN');
  });

  it('requires If-Match and rejects a stale draft version', async () => {
    const missing = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/venues/museum-demo/draft',
      headers: { ...auth(MUSEUM_SUBJECT), 'content-type': 'application/json' },
      payload: { document: await currentDraftDocument() },
    });
    expect(missing.statusCode).toBe(428);

    const stale = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/venues/museum-demo/draft',
      headers: {
        ...auth(MUSEUM_SUBJECT),
        'content-type': 'application/json',
        'if-match': draftEtag('museum-demo', 999),
      },
      payload: { document: await currentDraftDocument() },
    });
    expect(stale.statusCode).toBe(412);
  });

  it('publishes a new revision and keeps history immutable', async () => {
    const draft = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/venues/museum-demo/draft',
      headers: auth(MUSEUM_SUBJECT),
    });
    const document = draft.json().document;
    document.facts = document.facts.map((fact: { id: string; value: unknown }) =>
      fact.id === 'f-lift-main' ? { ...fact, value: 'unavailable' } : fact,
    );

    const saved = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/venues/museum-demo/draft',
      headers: {
        ...auth(MUSEUM_SUBJECT),
        'content-type': 'application/json',
        'if-match': draft.json().etag,
      },
      payload: { document },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().draftVersion).toBe(2);

    const published = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/venues/museum-demo/publish',
      headers: {
        ...auth(MUSEUM_SUBJECT),
        'content-type': 'application/json',
        'idempotency-key': 'publish-lift-outage-1',
      },
      payload: {
        draftVersion: 2,
        expectedPublishedRevision: 1,
        changeSummary: 'Main lift reported unavailable; ground-floor option retained.',
      },
    });
    expect(published.statusCode).toBe(200);
    expect(published.json().revision).toBe(2);

    const current = await app.inject({ method: 'GET', url: '/api/v1/venues/museum-demo/snapshot' });
    expect(current.json().revision).toBe(2);
    const lift = current.json().facts.find((fact: { id: string }) => fact.id === 'f-lift-main');
    expect(lift.value).toBe('unavailable');

    const historical = await app.inject({
      method: 'GET',
      url: '/api/v1/venues/museum-demo/revisions/1',
    });
    expect(historical.statusCode).toBe(200);
    const oldLift = historical.json().facts.find((fact: { id: string }) => fact.id === 'f-lift-main');
    expect(oldLift.value).toBe('operational');
  });

  it('replays the same idempotency key and rejects a different body', async () => {
    const draft = await prepareDraftBump();
    const headers = {
      ...auth(MUSEUM_SUBJECT),
      'content-type': 'application/json',
      'idempotency-key': 'same-key',
    };
    const payload = {
      draftVersion: draft.draftVersion,
      expectedPublishedRevision: 1,
      changeSummary: 'First summary',
    };
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/venues/museum-demo/publish',
      headers,
      payload,
    });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/venues/museum-demo/publish',
      headers,
      payload,
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().reused).toBe(true);
    expect(second.json().revision).toBe(first.json().revision);

    const conflict = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/venues/museum-demo/publish',
      headers,
      payload: { ...payload, changeSummary: 'Different summary' },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('rejects concurrent publish when expected revision is stale', async () => {
    const draft = await prepareDraftBump();
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/venues/museum-demo/publish',
      headers: {
        ...auth(MUSEUM_SUBJECT),
        'content-type': 'application/json',
        'idempotency-key': 'rev-a',
      },
      payload: {
        draftVersion: draft.draftVersion,
        expectedPublishedRevision: 1,
        changeSummary: 'First publish',
      },
    });
    expect(first.statusCode).toBe(200);

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/venues/museum-demo/publish',
      headers: {
        ...auth(MUSEUM_SUBJECT),
        'content-type': 'application/json',
        'idempotency-key': 'rev-b',
      },
      payload: {
        draftVersion: draft.draftVersion,
        expectedPublishedRevision: 1,
        changeSummary: 'Stale expected revision',
      },
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('REVISION_CONFLICT');
  });

  it('lists only published venues for a publisher catalogue', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/publishers/publisher-cafes/venues',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().venues.map((v: { venueId: string }) => v.venueId).sort()).toEqual([
      'cafe-market',
      'cafe-riverside',
    ]);
    expect(JSON.stringify(response.json())).not.toContain(CAFE_SUBJECT);
  });

  it('enforces wildcard CORS only on public GETs and restricts admin/demo routes to allowlisted origins', async () => {
    const publicRes = await app.inject({
      method: 'GET',
      url: '/api/v1/venues/museum-demo/snapshot',
      headers: { origin: 'https://untrusted.example' },
    });
    expect(publicRes.statusCode).toBe(200);
    expect(publicRes.headers['access-control-allow-origin']).toBe('*');
    expect(publicRes.headers.vary).toBe('Origin');

    const adminUntrusted = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/me/venues',
      headers: {
        ...auth(MUSEUM_SUBJECT),
        origin: 'https://untrusted.example',
      },
    });
    expect(adminUntrusted.headers['access-control-allow-origin']).toBeUndefined();
    expect(adminUntrusted.headers.vary).toBe('Origin');

    const adminPreflightUntrusted = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/admin/me/venues',
      headers: { origin: 'https://untrusted.example' },
    });
    expect(adminPreflightUntrusted.statusCode).toBe(403);
    expect(adminPreflightUntrusted.headers['access-control-allow-origin']).toBeUndefined();

    const adminAllowlisted = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/me/venues',
      headers: {
        ...auth(MUSEUM_SUBJECT),
        origin: museumOrigin,
      },
    });
    expect(adminAllowlisted.statusCode).toBe(200);
    expect(adminAllowlisted.headers['access-control-allow-origin']).toBe(museumOrigin);
    expect(adminAllowlisted.headers.vary).toBe('Origin');
  });

  async function currentDraftDocument() {
    const draft = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/venues/museum-demo/draft',
      headers: auth(MUSEUM_SUBJECT),
    });
    return draft.json().document;
  }

  async function prepareDraftBump() {
    const draft = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/venues/museum-demo/draft',
      headers: auth(MUSEUM_SUBJECT),
    });
    const document = draft.json().document;
    document.facts = document.facts.map((fact: { id: string; value: unknown }) =>
      fact.id === 'f-lift-main' ? { ...fact, value: 'unavailable' } : fact,
    );
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/venues/museum-demo/draft',
      headers: {
        ...auth(MUSEUM_SUBJECT),
        'content-type': 'application/json',
        'if-match': draft.json().etag,
      },
      payload: { document },
    });
    expect(saved.statusCode).toBe(200);
    return saved.json();
  }
});

function auth(subject: string) {
  return { authorization: `Bearer test:${subject}` };
}

async function resetSchema(db: Db) {
  await db.query(`
    DROP TABLE IF EXISTS inference_session_runs CASCADE;
    DROP TABLE IF EXISTS inference_budgets CASCADE;
    DROP TABLE IF EXISTS audit_events CASCADE;
    DROP TABLE IF EXISTS publication_requests CASCADE;
    DROP TABLE IF EXISTS venue_current CASCADE;
    DROP TABLE IF EXISTS venue_publications CASCADE;
    DROP TABLE IF EXISTS venue_drafts CASCADE;
    DROP TABLE IF EXISTS venue_memberships CASCADE;
    DROP TABLE IF EXISTS publisher_origins CASCADE;
    DROP TABLE IF EXISTS venues CASCADE;
    DROP TABLE IF EXISTS schema_migrations CASCADE;
  `);
}

async function runMigrate() {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync('pnpm', ['--filter', '@accessrelay/api', 'db:migrate'], {
    cwd: process.cwd(),
    env: process.env,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || 'migrate failed');
  }
}

async function runSeed() {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync('pnpm', ['--filter', '@accessrelay/api', 'db:seed:demo'], {
    cwd: process.cwd(),
    env: process.env,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || 'seed failed');
  }
}
