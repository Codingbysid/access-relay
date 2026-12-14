import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig, type AppConfig } from '../../apps/api/src/config.js';
import { createPool, type Db } from '../../apps/api/src/db.js';
import { buildServer } from '../../apps/api/src/server.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL?.trim() ||
  'postgresql://accessrelay@127.0.0.1:5432/accessrelay_test';

const COORDINATOR = 'http://plan.localtest.me:8080';
const SECRET = 'integration-session-signing-secret-32b';
const FIXED_NOW = new Date('2026-12-08T10:00:00.000Z');
const DAILY_BUCKET = `global:daily:${FIXED_NOW.toISOString().slice(0, 10)}`;

const ACCESS_PAGE =
  '<html><body><p>The main entrance is step-free and level.</p><p>A wheelchair accessible toilet is on the ground floor.</p></body></html>';

function landingHtml(extraLinks: string[] = ['/accessibility/']): string {
  return `<html><body><p>Welcome.</p>${extraLinks
    .map((href) => `<a href="${href}">Accessibility information</a>`)
    .join('')}</body></html>`;
}

type ModelBehaviour = 'ok' | 'upstream_error';

/** Outbound fetch used by venue research: serves site pages and answers the model call. */
function makeFetch(
  options: { links?: string[]; model?: ModelBehaviour; usageTokens?: number; modelDelayMs?: number } = {},
) {
  const modelCalls: string[] = [];
  const impl = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/chat/completions')) {
      modelCalls.push(url);
      if (options.modelDelayMs) await new Promise((resolve) => setTimeout(resolve, options.modelDelayMs));
      if (options.model === 'upstream_error') return new Response('boom', { status: 500 });
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const line = (body.messages[1]?.content ?? '')
        .split('\n')
        .find((l) => l.includes('The main entrance is step-free and level.'));
      const sentenceId = line ? /^\[(S\d+)\]/.exec(line)?.[1] : undefined;
      return Response.json({
        usage: { total_tokens: options.usageTokens ?? 100 },
        choices: [
          {
            message: {
              content: JSON.stringify({
                claims: [
                  {
                    property: 'step_free_entrance',
                    value: true,
                    state: 'known',
                    sentenceId,
                  },
                ],
              }),
            },
          },
        ],
      });
    }
    const isAccess = !/^https:\/\/museum\.example\/?$/.test(url);
    return new Response(isAccess ? ACCESS_PAGE : landingHtml(options.links), {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    });
  });
  return { impl: impl as unknown as typeof fetch, modelCalls };
}

describe('POST /api/v1/research/venue-facts shared inference quota (real PostgreSQL)', () => {
  let db: Db;
  const apps: FastifyInstance[] = [];
  let baseConfig: AppConfig;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    process.env.ALLOW_TEST_AUTH = 'true';
    process.env.AI_ENABLED = 'true';
    process.env.SESSION_SIGNING_SECRET = SECRET;
    process.env.PUBLIC_COORDINATOR_ORIGIN = COORDINATOR;

    db = createPool(TEST_DATABASE_URL);
    await resetSchema(db);
    await runMigrate();

    baseConfig = {
      ...loadConfig(),
      allowTestAuth: true,
      databaseUrl: TEST_DATABASE_URL,
      aiEnabled: true,
      sessionSigningSecret: SECRET,
      llmRouterBaseUrl: 'https://llm.example/v1',
      llmRouterApiKey: 'test-upstream-key',
      llmAllowedModels: ['gemini-2.5-flash'],
      aiGlobalDailyTokenLimit: 50_000,
      publicCoordinatorOrigin: COORDINATOR,
      inferenceMaxRunsPerSession: 3,
      inferenceMaxConcurrentPerSession: 3,
      inferenceMaxCallsPerRun: 24,
      inferenceMaxTokensPerRun: 12_000,
      inferenceMaxOutputTokens: 2048,
      demoSessionRateLimitMax: 100,
    };
  });

  beforeEach(async () => {
    await db.query('DELETE FROM inference_session_runs');
    await db.query('DELETE FROM inference_budgets');
  });

  afterAll(async () => {
    for (const app of apps) await app.close();
    await db.end();
  });

  async function serverWith(
    config: AppConfig,
    deps: ReturnType<typeof makeFetch>,
    database: Db = db,
  ): Promise<FastifyInstance> {
    const app = await buildServer({
      config,
      db: database,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
      researchDeps: { fetchImpl: deps.impl, resolveHostname: async () => ['203.0.113.10'] },
    });
    await app.ready();
    apps.push(app);
    return app;
  }

  async function mintToken(app: FastifyInstance): Promise<string> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/demo/session',
      headers: { origin: COORDINATOR },
    });
    expect(response.statusCode).toBe(200);
    return (response.json() as { token: string }).token;
  }

  function research(app: FastifyInstance, token: string | null, runId = 'research-run-1') {
    return app.inject({
      method: 'POST',
      url: '/api/v1/research/venue-facts',
      headers: {
        origin: COORDINATOR,
        'content-type': 'application/json',
        'x-accessrelay-run-id': runId,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      payload: { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
    });
  }

  async function dailyBucket() {
    const result = await db.query<{ reserved_tokens: string; settled_tokens: string }>(
      `SELECT reserved_tokens, settled_tokens FROM inference_budgets WHERE bucket_id = $1`,
      [DAILY_BUCKET],
    );
    return result.rows[0];
  }

  it('reserves, calls the model ONCE per venue, and settles the real token usage', async () => {
    const deps = makeFetch({ usageTokens: 123 });
    const app = await serverWith(baseConfig, deps);
    const token = await mintToken(app);

    const response = await research(app, token);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.extractionMode).toBe('gemini_grounded');
    expect(body.claims.some((c: { extractionMethod: string }) => c.extractionMethod === 'gemini_grounded')).toBe(true);

    expect(body.pagesFetched.length).toBeGreaterThan(1);
    expect(deps.modelCalls).toHaveLength(1);
    const bucket = await dailyBucket();
    // Settled usage stays counted in the daily bucket; unused reservation is released.
    expect(Number(bucket?.reserved_tokens)).toBe(123);
    expect(Number(bucket?.settled_tokens)).toBe(123);
    const runs = await db.query(`SELECT 1 FROM inference_session_runs WHERE run_id = 'research-run-1'`);
    expect(runs.rowCount).toBe(1);
  });

  it('defaults allow 24 model calls per run and 3 concurrent calls per session', () => {
    const env = { ...process.env };
    delete env.INFERENCE_MAX_CALLS_PER_RUN;
    delete env.INFERENCE_MAX_CONCURRENT_PER_SESSION;
    const defaults = loadConfig(env);
    expect(defaults.inferenceMaxCallsPerRun).toBe(24);
    expect(defaults.inferenceMaxConcurrentPerSession).toBe(3);
  });

  it('serves three concurrent research stops in one session without a quota decline', async () => {
    const deps = makeFetch({ modelDelayMs: 120 });
    const app = await serverWith(baseConfig, deps);
    const token = await mintToken(app);

    const responses = await Promise.all(
      ['stop-a', 'stop-b', 'stop-c'].map((runId) => research(app, token, runId)),
    );
    for (const response of responses) {
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.extractionMode).toBe('gemini_grounded');
      expect(body.warnings.join(' ')).not.toMatch(/concurrency|limit|declined|unavailable/i);
    }
    expect(deps.modelCalls).toHaveLength(3);
  });

  it('waits out a transient session-concurrency decline instead of falling back', async () => {
    const deps = makeFetch({ modelDelayMs: 200 });
    const app = await serverWith(
      { ...baseConfig, inferenceMaxConcurrentPerSession: 1 },
      deps,
    );
    const token = await mintToken(app);

    const responses = await Promise.all([research(app, token, 'run-1'), research(app, token, 'run-2')]);
    for (const response of responses) {
      expect(response.statusCode).toBe(200);
      expect(response.json().extractionMode).toBe('gemini_grounded');
    }
    expect(deps.modelCalls).toHaveLength(2);
    const inflight = await db.query<{ reserved_tokens: string }>(
      `SELECT reserved_tokens FROM inference_budgets WHERE bucket_id LIKE 'session:%:inflight'`,
    );
    expect(inflight.rows.every((row) => Number(row.reserved_tokens) === 0)).toBe(true);
  });

  it('never calls the model without a funded session (keyword matching only)', async () => {
    const deps = makeFetch();
    const app = await serverWith(baseConfig, deps);

    const response = await research(app, null);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.extractionMode).toBe('heuristic_fallback');
    expect(body.warnings.join(' ')).toMatch(/No funded inference session/i);
    expect(deps.modelCalls).toHaveLength(0);
    expect(await dailyBucket()).toBeUndefined();
  });

  it('rejects an invalid funded session instead of ignoring it', async () => {
    const deps = makeFetch();
    const app = await serverWith(baseConfig, deps);
    const response = await research(app, 'not-a-real-token');
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(response.statusCode).toBeLessThan(500);
    expect(deps.modelCalls).toHaveLength(0);
  });

  it('enforces the per-run call cap and degrades honestly after it', async () => {
    const deps = makeFetch();
    const app = await serverWith({ ...baseConfig, inferenceMaxCallsPerRun: 1 }, deps);
    const token = await mintToken(app);

    const first = await research(app, token, 'capped-run');
    expect(first.json().extractionMode).toBe('gemini_grounded');
    const second = await research(app, token, 'capped-run');
    expect(second.statusCode).toBe(200);
    const body = second.json();
    expect(deps.modelCalls).toHaveLength(1);
    expect(body.warnings.join(' ')).toMatch(/call limit/i);
    expect(body.extractionMode).toBe('heuristic_fallback');
  });

  it('enforces the global daily token limit before any model spend', async () => {
    const deps = makeFetch();
    const app = await serverWith({ ...baseConfig, aiGlobalDailyTokenLimit: 100 }, deps);
    const token = await mintToken(app);

    const response = await research(app, token);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(deps.modelCalls).toHaveLength(0);
    expect(body.warnings.join(' ')).toMatch(/daily funded-inference token limit/i);
    expect(body.extractionMode).toBe('heuristic_fallback');
  });

  it('settles at zero tokens when the model call fails upstream', async () => {
    const deps = makeFetch({ model: 'upstream_error' });
    const app = await serverWith(baseConfig, deps);
    const token = await mintToken(app);

    const response = await research(app, token);
    expect(response.statusCode).toBe(200);
    expect(response.json().extractionMode).toBe('heuristic_fallback');
    const bucket = await dailyBucket();
    expect(Number(bucket?.reserved_tokens)).toBe(0);
    expect(Number(bucket?.settled_tokens)).toBe(0);
    const inflight = await db.query<{ reserved_tokens: string }>(
      `SELECT reserved_tokens FROM inference_budgets WHERE bucket_id LIKE 'session:%:inflight'`,
    );
    expect(inflight.rows.every((row) => Number(row.reserved_tokens) === 0)).toBe(true);
  });

  it('fails closed (no model call) when the quota store is unavailable', async () => {
    const deps = makeFetch();
    const healthy = await serverWith(baseConfig, deps);
    const token = await mintToken(healthy);

    const brokenDb = {
      connect: async () => {
        throw new Error('artificially unavailable');
      },
      query: async () => {
        throw new Error('artificially unavailable');
      },
      end: async () => undefined,
    } as unknown as Db;
    const broken = await serverWith(baseConfig, deps, brokenDb);

    const response = await research(broken, token);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(deps.modelCalls).toHaveLength(0);
    expect(body.warnings.join(' ')).toMatch(/Quota store unavailable/i);
    expect(body.extractionMode).toBe('heuristic_fallback');
  });
});

async function resetSchema(db: Db) {
  await db.query(`
    DROP TABLE IF EXISTS places_budgets CASCADE;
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
    throw new Error(`migrate failed: ${result.stderr || result.stdout}`);
  }
}
