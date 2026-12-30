import type { FastifyPluginAsync } from 'fastify';
import type { AppConfig } from '../config.js';
import { verifyFundedSession } from '../domain/session.js';
import {
  reserveInferenceQuota,
  settleInferenceQuota,
  type QuotaReservation,
} from '../domain/quotas.js';
import { ApiError } from '../errors.js';
import { requestBearerToken } from '../http/bearer.js';
import { runTier2WebSearchFallback } from '../lib/web-search-fallback.js';
import type { HostnameResolver } from '../security/ssrf.js';
import { researchVenueFacts, type InferenceGate, type ResearchResult } from '../services/venue-research.js';

const TIER2_NEED_KEYS = [
  'step_free',
  'doorway_width',
  'accessible_toilet',
  'lift',
  'parking',
] as const;

const CLAIM_PROPERTY_TO_NEED_KEY: Record<string, string> = {
  step_free_entrance: 'step_free',
  clear_width_cm: 'doorway_width',
  accessible_toilet: 'accessible_toilet',
  lift_present: 'lift',
  lift_state: 'lift',
  accessible_parking: 'parking',
};

function findMissingTier2Needs(result: ResearchResult): string[] {
  if (result.fetchStatus === 'blocked_by_site' || result.fetchStatus === 'unreachable') {
    return [...TIER2_NEED_KEYS];
  }
  const covered = new Set<string>();
  for (const claim of result.claims) {
    if (claim.state === 'known' && claim.supportingQuote.trim().length > 0) {
      const key = CLAIM_PROPERTY_TO_NEED_KEY[claim.property];
      if (key) covered.add(key);
    }
  }
  return TIER2_NEED_KEYS.filter((key) => !covered.has(key));
}

type ResearchBody = {
  placeId?: unknown;
  venueName?: unknown;
  officialWebsiteUrl?: unknown;
  visitDate?: unknown;
};

/** Per-call output cap for server-funded extraction (never above the shared inference cap). */
const RESEARCH_MAX_OUTPUT_TOKENS = 1024;
/**
 * A concurrency decline is transient (another stop's call is finishing), so wait briefly and retry.
 * Run, token and global daily caps are never retried: those decline permanently.
 */
const CONCURRENCY_RETRY_DELAYS_MS = [150, 300, 600, 1200];

function isSessionConcurrencyDecline(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.statusCode === 429 &&
    typeof error.details === 'object' &&
    error.details !== null &&
    (error.details as { reason?: unknown }).reason === 'session_concurrency'
  );
}

async function reserveWithConcurrencyRetry<T>(
  attempt: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  for (let i = 0; ; i += 1) {
    try {
      return await attempt();
    } catch (error) {
      const delay = CONCURRENCY_RETRY_DELAYS_MS[i];
      if (delay === undefined || !isSessionConcurrencyDecline(error) || signal?.aborted) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function asOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new ApiError('VALIDATION_FAILED', `${field} must be a string.`, 400);
  }
  return value.trim();
}

export type ResearchRouteDeps = {
  fetchImpl?: typeof fetch;
  resolveHostname?: HostnameResolver;
  webFallbackImpl?: typeof runTier2WebSearchFallback;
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

      // Cancel in-flight fetches and model calls if the client disconnects before we reply.
      // Attach to reply.raw (not request.raw, whose 'close' fires as soon as POST body parsing finishes).
      const abort = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableFinished) abort.abort(new Error('client closed request'));
      };

      // Server-funded Gemini extraction is only available to a verified funded session and
      // always goes through the shared atomic quota path. No session means keyword matching.
      let inference: InferenceGate | undefined;
      const token = requestBearerToken(request);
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
        // Research stops run side by side, so a session may hold at least the configured
        // concurrency even when its token was minted with a lower cap.
        const maxConcurrent = Math.max(claims.maxConcurrent, config.inferenceMaxConcurrentPerSession);
        inference = {
          maxOutputTokens,
          maxTokensPerRun: config.inferenceMaxTokensPerRun,
          reserve: (tokenReserve) =>
            reserveWithConcurrencyRetry(
              () =>
                reserveInferenceQuota({
                  db: app.db,
                  sessionId: claims.sid,
                  runId,
                  maxRuns: claims.maxRuns,
                  maxConcurrent,
                  maxCallsPerRun: config.inferenceMaxCallsPerRun,
                  maxTokensPerRun: config.inferenceMaxTokensPerRun,
                  tokenReserve,
                  dailyTokenLimit: config.aiGlobalDailyTokenLimit,
                  now: app.now(),
                }),
              abort.signal,
            ),
          settle: (reservation, settledTokens) =>
            settleInferenceQuota({
              db: app.db,
              reservation: reservation as QuotaReservation,
              settledTokens,
            }),
        };
      }


      reply.raw.on('close', onClose);

      try {
        const venueName = asOptionalString(body.venueName, 'venueName');
        const result = await researchVenueFacts(
          config,
          {
            placeId: asOptionalString(body.placeId, 'placeId'),
            venueName,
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

        let webFallback = null;
        const missingNeeds = findMissingTier2Needs(result);
        const geminiApiKey =
          process.env.GEMINI_API_KEY?.trim() || config.llmRouterApiKey?.trim() || '';
        const geminiModel =
          process.env.GEMINI_MODEL?.trim() || config.llmAllowedModels[0] || 'gemini-3.8-flash';
        if (
          missingNeeds.length > 0 &&
          (config.aiEnabled || deps.webFallbackImpl) &&
          (geminiApiKey || deps.webFallbackImpl) &&
          !abort.signal.aborted
        ) {
          let fallbackVenueName = venueName || '';
          if (!fallbackVenueName) {
            try {
              fallbackVenueName = new URL(officialWebsiteUrl).hostname.replace(/^www\./, '');
            } catch {
              fallbackVenueName = '';
            }
          }
          try {
            webFallback = await (deps.webFallbackImpl ?? runTier2WebSearchFallback)({
              venueName: fallbackVenueName,
              missingNeeds,
              apiKey: geminiApiKey,
              model: geminiModel,
              fetchImpl: deps.fetchImpl,
            });
          } catch {
            // Graceful fallback: never fail Tier-1 research if Tier-2 errors.
            webFallback = null;
          }
        }

        return reply.code(200).send({
          schemaVersion: '1.0',
          ...result,
          webFallback,
        });
      } finally {
        reply.raw.off('close', onClose);
      }
    });
  };
}
