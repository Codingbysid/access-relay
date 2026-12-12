import Fastify from 'fastify';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from './config.js';
import { createStaffVerifier } from './auth/supabase.js';
import { createPool, type Db } from './db.js';
import { ApiError, errorEnvelope } from './errors.js';
import { redactForLog } from './logging.js';
import { adminRoutes } from './routes/admin.js';
import { healthRoutes } from './routes/health.js';
import { inferenceRoutes } from './routes/inference.js';
import { placesRoutes } from './routes/places.js';
import { publicRoutes } from './routes/public.js';
import { researchRoutes } from './routes/research.js';
import type { HostnameResolver } from './security/ssrf.js';
import './types.js';

function isApiError(error: unknown): error is ApiError {
  if (error instanceof ApiError) return true;
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: unknown; code?: unknown; statusCode?: unknown; message?: unknown };
  return (
    candidate.name === 'ApiError' &&
    typeof candidate.code === 'string' &&
    typeof candidate.statusCode === 'number' &&
    typeof candidate.message === 'string'
  );
}

export type BuildServerOptions = {
  config: AppConfig;
  db?: Db;
  now?: () => Date;
  skipManifestValidation?: boolean;
  /** Test seam: outbound fetch + DNS used by venue research (site pages and the model call). */
  researchDeps?: { fetchImpl?: typeof fetch; resolveHostname?: HostnameResolver };
};

export async function buildServer(options: BuildServerOptions) {
  const app = Fastify({
    logger: {
      level: options.config.nodeEnv === 'test' ? 'silent' : 'info',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers["x-api-key"]',
          'req.headers.cookie',
          'req.body',
        ],
        censor: '[redacted]',
      },
    },
    genReqId: () => crypto.randomUUID(),
    bodyLimit: Math.max(options.config.inferenceMaxRequestBytes, 256 * 1024),
  });

  const db = options.db ?? createPool(options.config.databaseUrl);
  const verifyStaff = createStaffVerifier(options.config);
  const now = options.now ?? (() => new Date());

  app.decorate('db', db);
  app.decorate('verifyStaff', verifyStaff);
  app.decorate('now', now);

  // Skip when bootstrapping Cloud Run before HTTPS partner sites exist, or when
  // sites/ is not present in the API container image.
  if (
    options.config.nodeEnv === 'production' &&
    !options.skipManifestValidation &&
    !options.config.publicOriginsBootstrap
  ) {
    await assertProductionManifestsClean();
  }

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  });

  const allowedOrigins = new Set([
    options.config.publicCoordinatorOrigin,
    options.config.publicMuseumOrigin,
    options.config.publicCafesOrigin,
  ]);

  // Public read routes allow wildcard CORS; admin, demo session, and inference routes require allowlisted origins.
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0] ?? request.url;
    if (!path.startsWith('/api/v1/')) return;
    const origin =
      typeof request.headers.origin === 'string' ? request.headers.origin.replace(/\/$/, '') : null;

    reply.header('Vary', 'Origin');

    const isPublicReadPath =
      path.startsWith('/api/v1/health/') ||
      path.startsWith('/api/v1/publishers/') ||
      path.startsWith('/api/v1/venues/');
    const isCoordinatorResearchPath =
      path.startsWith('/api/v1/research/') || path.startsWith('/api/v1/places/');
    const reqMethod = request.method.toUpperCase();
    const acrm =
      typeof request.headers['access-control-request-method'] === 'string'
        ? request.headers['access-control-request-method'].toUpperCase()
        : null;
    const isPublicRead =
      isPublicReadPath &&
      (reqMethod === 'GET' ||
        reqMethod === 'HEAD' ||
        (reqMethod === 'OPTIONS' && (!acrm || acrm === 'GET' || acrm === 'HEAD')));

    if (isPublicRead) {
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Access-Control-Allow-Methods', 'GET,OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Content-Type, If-None-Match');
      reply.header('Access-Control-Expose-Headers', 'ETag, x-request-id');
      if (reqMethod === 'OPTIONS') {
        return reply.code(204).send();
      }
      return;
    }

    if (origin && allowedOrigins.has(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
    }
    reply.header('Access-Control-Allow-Methods', 'GET,PUT,POST,OPTIONS');
    reply.header(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, If-Match, If-None-Match, Idempotency-Key, X-AccessRelay-Run-Id',
    );
    reply.header('Access-Control-Expose-Headers', 'ETag, x-request-id, x-accessrelay-run-id');
    if (reqMethod === 'OPTIONS') {
      return reply.code(origin && allowedOrigins.has(origin) ? 204 : 403).send();
    }

    // Research/places are coordinator-origin allowlisted POSTs (not wildcard public reads).
    if (isCoordinatorResearchPath && origin && !allowedOrigins.has(origin)) {
      return reply.code(403).send(errorEnvelope('FORBIDDEN', 'Origin not allowed.', request.id));
    }
  });

  const handleError = (
    error: unknown,
    request: { id: string; log?: { error?: (err: unknown) => void } },
    reply: { code: (status: number) => { send: (payload: unknown) => unknown } },
  ) => {
    if (isApiError(error)) {
      return reply.code(error.statusCode).send(errorEnvelope(error.code, error.message, request.id));
    }
    request.log?.error?.(redactForLog(error));
    return reply
      .code(500)
      .send(errorEnvelope('INTERNAL_ERROR', 'An unexpected error occurred.', request.id));
  };

  app.setErrorHandler(handleError);

  await app.register(
    async (api) => {
      api.setErrorHandler(handleError);
      await api.register(healthRoutes);
      await api.register(publicRoutes);
      await api.register(adminRoutes);
      await api.register(inferenceRoutes(options.config));
      await api.register(placesRoutes(options.config, db, now));
      await api.register(researchRoutes(options.config, options.researchDeps));
    },
    { prefix: '/api/v1' },
  );

  app.addHook('onClose', async () => {
    if (!options.db) await db.end();
  });

  return app;
}

/** Production gate: built partner manifests must not advertise localhost or .example peers. */
export async function assertProductionManifestsClean(
  sitesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../sites'),
): Promise<void> {
  const sites = ['coordinator', 'museum', 'cafes'];
  for (const site of sites) {
    const manifestPath = join(sitesRoot, site, 'agent-manifest.json');
    let raw: string;
    try {
      raw = await readFile(manifestPath, 'utf8');
    } catch {
      continue;
    }
    if (/localhost|127\.0\.0\.1|\.example/i.test(raw)) {
      throw new Error(
        `Production startup refused: ${manifestPath} still contains localhost or .example hosts.`,
      );
    }
  }
}
