import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import { verifyFundedSession } from '../domain/session.js';
import {
  reserveInferenceQuota,
  settleInferenceQuota,
  type QuotaReservation,
} from '../domain/quotas.js';
import { ApiError } from '../errors.js';
import type { HostnameResolver } from '../security/ssrf.js';
import { researchVenueFacts, type InferenceGate } from '../services/venue-research.js';

type ResearchBody = {
  placeId?: unknown;
  venueName?: unknown;
  officialWebsiteUrl?: unknown;
  visitDate?: unknown;
};

/** Per-call output cap for server-funded extraction (never above the shared inference cap). */
const RESEARCH_MAX_OUTPUT_TOKENS = 1024;

function asOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new ApiError('VALIDATION_FAILED', `${field} must be a string.`, 400);
  }
  return value.trim();
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

export type ResearchRouteDeps = {
  fetchImpl?: typeof fetch;
  resolveHostname?: HostnameResolver;
};

export function researchRoutes(config: AppConfig, deps: ResearchRouteDeps = {}): FastifyPluginAsync {
  return async (app) => {
    app.post('/research/venue-facts', async (request, reply) => {
      const body = (request.body ?? {}) as ResearchBody;
      const officialWebsiteUrl = asOptionalString(body.officialWebsiteUrl, 'officialWebsiteUrl');
      if (!officialWebsiteUrl) {
        throw new ApiError('VALIDATION_FAILED', 'officialWebsiteUrl is required.', 400);
      }

      // Explicitly reject private planner fields if a client smuggles them.
      const bannedKeys = [
        'requirements',
        'requirementProfile',
        'profile',
        'clearWidthCm',
        'wheelchairWidth',
        'diagnosis',
        'privatePlannerState',
      ];
      for (const key of bannedKeys) {
        if (Object.prototype.hasOwnProperty.call(body, key)) {
          throw new ApiError(
            'BAD_REQUEST',
            'Private requirement fields are not accepted by venue research.',
            400,
            { code: 'PRIVATE_DATA_REJECTED', field: key },
          );
        }
      }

      // Server-funded Gemini extraction is only available to a verified funded session and
      // always goes through the shared atomic quota path. No session means keyword matching.
      let inference: InferenceGate | undefined;
      const token = bearerToken(request);
      if (token && config.sessionSigningSecret && config.aiEnabled) {
        const origin =
          typeof request.headers.origin === 'string' && request.headers.origin.trim()
            ? request.headers.origin.replace(/\/$/, '')
            : undefined;
        const claims = verifyFundedSession(token, config.sessionSigningSecret, app.now(), origin);
        const runIdHeader = request.headers['x-accessrelay-run-id'];
        const runId =
          typeof runIdHeader === 'string' && runIdHeader.trim()
            ? runIdHeader.trim().slice(0, 120)
            : `research-${crypto.randomUUID()}`;
        const maxOutputTokens = Math.min(RESEARCH_MAX_OUTPUT_TOKENS, config.inferenceMaxOutputTokens);
        inference = {
          maxOutputTokens,
          maxTokensPerRun: config.inferenceMaxTokensPerRun,
          reserve: (tokenReserve) =>
            reserveInferenceQuota({
              db: app.db,
              sessionId: claims.sid,
              runId,
              maxRuns: claims.maxRuns,
              maxConcurrent: claims.maxConcurrent,
              maxCallsPerRun: config.inferenceMaxCallsPerRun,
              maxTokensPerRun: config.inferenceMaxTokensPerRun,
              tokenReserve,
              dailyTokenLimit: config.aiGlobalDailyTokenLimit,
              now: app.now(),
            }),
          settle: (reservation, settledTokens) =>
            settleInferenceQuota({
              db: app.db,
              reservation: reservation as QuotaReservation,
              settledTokens,
            }),
        };
      }

      // Cancel in-flight fetches and model calls if the client disconnects before we reply.
      // Attach to reply.raw (not request.raw, whose 'close' fires as soon as POST body parsing finishes).
      const abort = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableFinished) abort.abort(new Error('client closed request'));
      };
      reply.raw.on('close', onClose);

      try {
        const result = await researchVenueFacts(
          config,
          {
            placeId: asOptionalString(body.placeId, 'placeId'),
            venueName: asOptionalString(body.venueName, 'venueName'),
            officialWebsiteUrl,
            visitDate: asOptionalString(body.visitDate, 'visitDate'),
          },
          {
            inference,
            signal: abort.signal,
            now: () => app.now(),
            fetchImpl: deps.fetchImpl,
            resolveHostname: deps.resolveHostname,
          },
        );

        return reply.code(200).send({
          schemaVersion: '1.0',
          ...result,
        });
      } finally {
        reply.raw.off('close', onClose);
      }
    });
  };
}
