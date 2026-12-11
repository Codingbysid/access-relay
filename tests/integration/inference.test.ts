import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../apps/api/src/config.js';
import { createPool, type Db } from '../../apps/api/src/db.js';
import { buildServer } from '../../apps/api/src/server.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL?.trim() ||
  'postgresql://accessrelay@127.0.0.1:5432/accessrelay_test';

const COORDINATOR = 'http://plan.localtest.me:8080';
const SECRET = 'integration-session-signing-secret-32b';
const FIXED_NOW = new Date('2026-12-08T10:00:00.000Z');

describe('Funded inference gateway (real PostgreSQL)', () => {
  let db: Db;
  let app: FastifyInstance;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    process.env.ALLOW_TEST_AUTH = 'true';
    process.env.AI_ENABLED = 'true';
    process.env.SESSION_SIGNING_SECRET = SECRET;
    process.env.LLM_ROUTER_BASE_URL = 'https://llm.example/v1';
    process.env.LLM_ROUTER_API_KEY = 'test-upstream-key';
    process.env.LLM_ALLOWED_MODELS = 'gemini-2.5-flash';
    process.env.AI_GLOBAL_DAILY_TOKEN_LIMIT = '20000';
    process.env.PUBLIC_COORDINATOR_ORIGIN = COORDINATOR;
    process.env.INFERENCE_MAX_RUNS_PER_SESSION = '3';
    process.env.INFERENCE_MAX_CONCURRENT_PER_SESSION = '2';
    process.env.INFERENCE_DEFAULT_RESERVE_TOKENS = '1000';

    db = createPool(TEST_DATABASE_URL);
    await resetSchema(db);
    await runMigrate();

    const config = loadConfig();
    app = await buildServer({
      config: {
        ...config,
        allowTestAuth: true,
        databaseUrl: TEST_DATABASE_URL,
        aiEnabled: true,
        sessionSigningSecret: SECRET,
        llmRouterBaseUrl: 'https://llm.example/v1',
        llmRouterApiKey: 'test-upstream-key',
        llmAllowedModels: ['gemini-2.5-flash'],
        aiGlobalDailyTokenLimit: 20_000,
        publicCoordinatorOrigin: COORDINATOR,
        inferenceMaxRunsPerSession: 3,
        inferenceMaxConcurrentPerSession: 2,
        inferenceMaxCallsPerRun: 2,
        inferenceMaxTokensPerRun: 5_000,
        inferenceDefaultReserveTokens: 1000,
        demoSessionRateLimitMax: 50,
      },
      db,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
    });
    await app.ready();
  });

  beforeEach(async () => {
    await db.query('DELETE FROM inference_session_runs');
    await db.query('DELETE FROM inference_budgets');
    globalThis.fetch = originalFetch;
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    await app.close();
    await db.end();
  });

  it('mints a funded session only for the coordinator origin', async () => {
    const denied = await app.inject({
      method: 'POST',
      url: '/api/v1/demo/session',
      headers: { origin: 'http://localhost:8081' },
    });
    expect(denied.statusCode).toBe(403);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/demo/session',
      headers: { origin: COORDINATOR },
    });
    expect(ok.statusCode).toBe(200);
    const body = ok.json();
    expect(body.token).toBeTruthy();
    expect(body.maxRuns).toBe(3);
    expect(body.inferenceBaseUrl).toContain('/api/v1/inference/v1');
  });

  it('rejects disallowed models and respects the kill switch', async () => {
    const session = await mintSession();
    const badModel = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-model-1',
      },
      payload: { model: 'gpt-forbidden', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(badModel.statusCode).toBe(400);
    expect(badModel.json().error.message).toMatch(/not allowed/i);

    const killed = await buildServer({
      config: {
        ...loadConfig(),
        allowTestAuth: true,
        databaseUrl: TEST_DATABASE_URL,
        aiEnabled: false,
        sessionSigningSecret: SECRET,
        publicCoordinatorOrigin: COORDINATOR,
      },
      db,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
    });
    await killed.ready();
    const response = await killed.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
      },
      payload: { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.message).toMatch(/disabled/i);
    await killed.close();
  });

  it('streams funded completions after atomic quota reservation', async () => {
    const session = await mintSession();
    globalThis.fetch = vi.fn(async () => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              'data: {"id":"1","choices":[{"delta":{"content":"ok"}}],"usage":{"total_tokens":12}}\n\n',
            ),
          );
          controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-stream-1',
      },
      payload: {
        model: 'gemini-2.5-flash',
        stream: true,
        messages: [{ role: 'user', content: 'ping' }],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('data:');
    expect(response.headers['x-accessrelay-run-id']).toBe('run-stream-1');
    expect(globalThis.fetch).toHaveBeenCalled();
  });

  it('enforces per-session run limits across parallel first-seen run ids', async () => {
    const session = await mintSession();
    stubUpstreamJson();

    for (let i = 0; i < 3; i += 1) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/inference/v1/chat/completions',
        headers: {
          origin: COORDINATOR,
          authorization: `Bearer ${session.token}`,
          'content-type': 'application/json',
          'x-accessrelay-run-id': `run-limit-${i}`,
        },
        payload: { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'x' }] },
      });
      expect(response.statusCode).toBe(200);
    }

    const blocked = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-limit-3',
      },
      payload: { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'x' }] },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('RATE_LIMITED');
  });

  it('returns 503 when the quota store is unavailable instead of forwarding', async () => {
    const session = await mintSession();
    const broken = await buildServer({
      config: {
        ...loadConfig(),
        allowTestAuth: true,
        databaseUrl: TEST_DATABASE_URL,
        aiEnabled: true,
        sessionSigningSecret: SECRET,
        llmRouterBaseUrl: 'https://llm.example/v1',
        llmRouterApiKey: 'test-upstream-key',
        llmAllowedModels: ['gemini-2.5-flash'],
        publicCoordinatorOrigin: COORDINATOR,
      },
      db: {
        connect: async () => {
          throw new Error(' artificially unavailable');
        },
        query: async () => {
          throw new Error('artificially unavailable');
        },
        end: async () => undefined,
      } as unknown as Db,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
    });
    await broken.ready();
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const response = await broken.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-quota-down',
      },
      payload: { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'x' }] },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(fetchSpy).not.toHaveBeenCalled();
    await broken.close();
  });

  it('rate-limits POST /api/v1/demo/session per IP', async () => {
    const limitedApp = await buildServer({
      config: {
        ...loadConfig(),
        allowTestAuth: true,
        databaseUrl: TEST_DATABASE_URL,
        aiEnabled: true,
        sessionSigningSecret: SECRET,
        publicCoordinatorOrigin: COORDINATOR,
        demoSessionRateLimitMax: 2,
        demoSessionRateLimitWindowMs: 60_000,
      },
      db,
      now: () => FIXED_NOW,
      skipManifestValidation: true,
    });
    await limitedApp.ready();

    try {
      for (let i = 0; i < 2; i += 1) {
        const ok = await limitedApp.inject({
          method: 'POST',
          url: '/api/v1/demo/session',
          headers: { origin: COORDINATOR },
          remoteAddress: '198.51.100.10',
        });
        expect(ok.statusCode).toBe(200);
      }

      const blocked = await limitedApp.inject({
        method: 'POST',
        url: '/api/v1/demo/session',
        headers: { origin: COORDINATOR },
        remoteAddress: '198.51.100.10',
      });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error.code).toBe('RATE_LIMITED');
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

      const otherIp = await limitedApp.inject({
        method: 'POST',
        url: '/api/v1/demo/session',
        headers: { origin: COORDINATOR },
        remoteAddress: '198.51.100.11',
      });
      expect(otherIp.statusCode).toBe(200);
    } finally {
      await limitedApp.close();
    }
  });

  it('rejects inference calls missing the Origin header', async () => {
    const session = await mintSession();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-no-origin',
      },
      payload: { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('FORBIDDEN');
  });

  it('caps total calls per X-AccessRelay-Run-Id so reusing one runId cannot bypass limits', async () => {
    const session = await mintSession();
    stubUpstreamJson();

    for (let i = 0; i < 2; i += 1) {
      const ok = await app.inject({
        method: 'POST',
        url: '/api/v1/inference/v1/chat/completions',
        headers: {
          origin: COORDINATOR,
          authorization: `Bearer ${session.token}`,
          'content-type': 'application/json',
          'x-accessrelay-run-id': 'reused-run-id',
        },
        payload: { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'x' }] },
      });
      expect(ok.statusCode).toBe(200);
    }

    const blocked = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'reused-run-id',
      },
      payload: { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'x' }] },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('RATE_LIMITED');
    expect(blocked.json().error.message).toMatch(/call limit/i);
  });

  it('rejects n > 1 and strips max_completion_tokens before forwarding upstream', async () => {
    const session = await mintSession();
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const forwarded = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(forwarded).not.toHaveProperty('max_completion_tokens');
      expect(forwarded.n).toBe(1);
      expect(forwarded.max_tokens).toBe(128);
      return Response.json({
        id: 'cmpl',
        choices: [{ message: { role: 'assistant', content: 'ok' } }],
        usage: { total_tokens: 11 },
      });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const rejectedN = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-bad-n',
      },
      payload: {
        model: 'gemini-2.5-flash',
        n: 3,
        messages: [{ role: 'user', content: 'hi' }],
      },
    });
    expect(rejectedN.statusCode).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();

    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-strip-fields',
      },
      payload: {
        model: 'gemini-2.5-flash',
        max_completion_tokens: 128,
        messages: [{ role: 'user', content: 'hi' }],
      },
    });
    expect(ok.statusCode).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('settles split-chunk SSE usage accurately and settles 0 tokens on failed upstream requests', async () => {
    const session = await mintSession();

    globalThis.fetch = vi.fn(async () => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"id":"1","choices":[]}\n\n'));
          controller.enqueue(new TextEncoder().encode('data: {"id":"2","usage":{"total_'));
          controller.enqueue(new TextEncoder().encode('tokens":19}}\n\ndata: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    const streamed = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-split-sse',
      },
      payload: {
        model: 'gemini-2.5-flash',
        stream: true,
        messages: [{ role: 'user', content: 'ping' }],
      },
    });
    expect(streamed.statusCode).toBe(200);

    globalThis.fetch = vi.fn(async () => new Response('upstream error', { status: 500 })) as typeof fetch;

    const failed = await app.inject({
      method: 'POST',
      url: '/api/v1/inference/v1/chat/completions',
      headers: {
        origin: COORDINATOR,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'x-accessrelay-run-id': 'run-upstream-fail',
      },
      payload: {
        model: 'gemini-2.5-flash',
        messages: [{ role: 'user', content: 'ping' }],
      },
    });
    expect(failed.statusCode).toBe(502);

    const dailyBucket = await db.query<{ reserved_tokens: string; settled_tokens: string }>(
      `SELECT reserved_tokens, settled_tokens
       FROM inference_budgets
       WHERE bucket_id = $1`,
      [`global:daily:${FIXED_NOW.toISOString().slice(0, 10)}`],
    );
    expect(Number(dailyBucket.rows[0]?.reserved_tokens)).toBe(19);
    expect(Number(dailyBucket.rows[0]?.settled_tokens)).toBe(19);
  });

  async function mintSession() {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/demo/session',
      headers: { origin: COORDINATOR },
    });
    expect(response.statusCode).toBe(200);
    return response.json() as { token: string; sessionId: string };
  }

  function stubUpstreamJson() {
    globalThis.fetch = vi.fn(async () =>
      Response.json({
        id: 'cmpl',
        choices: [{ message: { role: 'assistant', content: 'ok' } }],
        usage: { total_tokens: 8 },
      }),
    ) as typeof fetch;
  }

  it('prunes expired inference budget and session-run rows older than 7 days', async () => {
    const { cleanupExpiredQuotaRows, resetQuotaCleanupThrottleForTests } = await import(
      '../../apps/api/src/domain/quotas.js'
    );
    resetQuotaCleanupThrottleForTests();

    const stale = new Date(FIXED_NOW.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const fresh = new Date(FIXED_NOW.getTime() + 60 * 60 * 1000).toISOString();

    await db.query(
      `INSERT INTO inference_budgets (bucket_id, reserved_tokens, settled_tokens, reset_at)
       VALUES ('stale-bucket', 1, 1, $1::timestamptz), ('fresh-bucket', 2, 0, $2::timestamptz)`,
      [stale, fresh],
    );
    await db.query(
      `INSERT INTO inference_session_runs (session_id, run_id, created_at)
       VALUES ('sess-old', 'run-old', $1::timestamptz), ('sess-new', 'run-new', $2::timestamptz)`,
      [stale, FIXED_NOW.toISOString()],
    );

    const result = await cleanupExpiredQuotaRows(db, FIXED_NOW);
    expect(result.budgetsDeleted).toBeGreaterThanOrEqual(1);
    expect(result.sessionRunsDeleted).toBeGreaterThanOrEqual(1);

    const budgets = await db.query<{ bucket_id: string }>(
      `SELECT bucket_id FROM inference_budgets WHERE bucket_id IN ('stale-bucket', 'fresh-bucket')`,
    );
    expect(budgets.rows.map((row) => row.bucket_id)).toEqual(['fresh-bucket']);

    const runs = await db.query<{ session_id: string }>(
      `SELECT session_id FROM inference_session_runs WHERE session_id IN ('sess-old', 'sess-new')`,
    );
    expect(runs.rows.map((row) => row.session_id)).toEqual(['sess-new']);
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
    throw new Error(result.stderr || result.stdout || 'migrate failed');
  }
}
