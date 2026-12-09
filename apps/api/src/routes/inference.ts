import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import { mintFundedSession, verifyFundedSession } from '../domain/session.js';
import { reserveInferenceQuota, settleInferenceQuota, type QuotaReservation } from '../domain/quotas.js';
import { ApiError, errorEnvelope } from '../errors.js';
import { redactForLog } from '../logging.js';

type ChatBody = {
  model?: unknown;
  stream?: unknown;
  messages?: unknown;
  max_tokens?: unknown;
  max_completion_tokens?: unknown;
  n?: unknown;
};

type IpRateLimitBucket = {
  timestamps: number[];
};

export function createSlidingWindowLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, IpRateLimitBucket>();
  return (key: string, nowMs: number): { allowed: true } | { allowed: false; retryAfterSec: number } => {
    if (maxRequests <= 0) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)) };
    }
    const cutoff = nowMs - windowMs;
    if (buckets.size > 10_000) {
      for (const [entryKey, entry] of buckets) {
        if (entry.timestamps.every((ts) => ts <= cutoff)) {
          buckets.delete(entryKey);
        }
      }
    }
    const bucket = buckets.get(key) ?? { timestamps: [] };
    const active = bucket.timestamps.filter((ts) => ts > cutoff);
    if (active.length >= maxRequests) {
      const oldest = active[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      bucket.timestamps = active;
      buckets.set(key, bucket);
      return { allowed: false, retryAfterSec };
    }
    active.push(nowMs);
    bucket.timestamps = active;
    buckets.set(key, bucket);
    return { allowed: true };
  };
}

export function createSseUsageParser() {
  const decoder = new TextDecoder();
  let buffer = '';
  let lastUsage: number | null = null;

  const consumeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    try {
      const parsed = JSON.parse(data) as {
        usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
      };
      if (typeof parsed.usage?.total_tokens === 'number') {
        lastUsage = parsed.usage.total_tokens;
      } else if (
        typeof parsed.usage?.prompt_tokens === 'number' &&
        typeof parsed.usage?.completion_tokens === 'number'
      ) {
        lastUsage = parsed.usage.prompt_tokens + parsed.usage.completion_tokens;
      }
    } catch {
      // ignore non-JSON or partial non-final payloads
    }
  };

  return {
    push(value: Uint8Array): number | null {
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        consumeLine(line);
      }
      return lastUsage;
    },
    finish(): number | null {
      buffer += decoder.decode();
      if (buffer.length > 0) {
        for (const line of buffer.split(/\r?\n/)) {
          consumeLine(line);
        }
        buffer = '';
      }
      return lastUsage;
    },
  };
}

export function inferenceRoutes(config: AppConfig): FastifyPluginAsync {
  const checkSessionMintRate = createSlidingWindowLimiter(
    config.demoSessionRateLimitMax,
    config.demoSessionRateLimitWindowMs,
  );

  return async (app) => {
    app.post('/demo/session', async (request, reply) => {
      const origin = requestOrigin(request);
      if (!origin || origin !== config.publicCoordinatorOrigin) {
        throw new ApiError(
          'FORBIDDEN',
          `Funded sessions are restricted to ${config.publicCoordinatorOrigin}.`,
          403,
        );
      }
      const clientIp = request.ip || 'unknown';
      const rate = checkSessionMintRate(clientIp, app.now().getTime());
      if (!rate.allowed) {
        reply.header('Retry-After', String(rate.retryAfterSec));
        throw new ApiError(
          'RATE_LIMITED',
          'Too many funded session requests from this IP; please try again shortly.',
          429,
        );
      }
      if (!config.sessionSigningSecret) {
        throw new ApiError(
          'DEPENDENCY_UNAVAILABLE',
          'SESSION_SIGNING_SECRET is not configured.',
          503,
        );
      }
      if (!config.aiEnabled) {
        // Session mint still works so the UI can show an honest disabled state,
        // but inference calls will 503. Prefer explicit signal in the payload.
      }

      const minted = mintFundedSession({
        origin,
        secret: config.sessionSigningSecret,
        now: app.now(),
        maxRuns: config.inferenceMaxRunsPerSession,
        maxConcurrent: config.inferenceMaxConcurrentPerSession,
        inferenceBaseUrl: `${publicApiBase(request)}/api/v1/inference/v1`,
      });

      request.log?.info?.(
        redactForLog({
          event: 'funded_session_minted',
          sessionId: minted.sessionId,
          origin,
          aiEnabled: config.aiEnabled,
        }),
      );

      return reply.code(200).send({
        ...minted,
        aiEnabled: config.aiEnabled,
        allowedModels: config.llmAllowedModels,
      });
    });

    app.post('/inference/v1/chat/completions', async (request, reply) => {
      if (!config.aiEnabled) {
        throw new ApiError('DEPENDENCY_UNAVAILABLE', 'Funded inference is disabled (AI_ENABLED=false).', 503);
      }
      if (!config.llmRouterBaseUrl || !config.llmRouterApiKey || !config.sessionSigningSecret) {
        throw new ApiError('DEPENDENCY_UNAVAILABLE', 'Funded inference upstream is not configured.', 503);
      }

      const origin = requestOrigin(request);
      const token = bearerToken(request);
      if (!token) throw new ApiError('UNAUTHORIZED', 'Funded session bearer token required.', 401);
      const claims = verifyFundedSession(token, config.sessionSigningSecret, app.now(), origin ?? undefined);

      const rawBody = request.body;
      const bodyBytes = Buffer.byteLength(JSON.stringify(rawBody ?? {}), 'utf8');
      if (bodyBytes > config.inferenceMaxRequestBytes) {
        throw new ApiError(
          'BAD_REQUEST',
          `Request exceeds ${config.inferenceMaxRequestBytes} byte limit.`,
          400,
        );
      }

      const body = (rawBody ?? {}) as ChatBody;
      const model = typeof body.model === 'string' ? body.model.trim() : '';
      if (!model || !config.llmAllowedModels.includes(model)) {
        throw new ApiError(
          'BAD_REQUEST',
          `Model not allowed. Permitted: ${config.llmAllowedModels.join(', ')}.`,
          400,
        );
      }
      if (body.n !== undefined && body.n !== 1) {
        throw new ApiError('BAD_REQUEST', 'Only n=1 is supported for funded inference.', 400);
      }

      const runIdHeader = request.headers['x-accessrelay-run-id'];
      const runId =
        typeof runIdHeader === 'string' && runIdHeader.trim()
          ? runIdHeader.trim()
          : `run-${crypto.randomUUID()}`;

      const requestedMax =
        typeof body.max_tokens === 'number'
          ? body.max_tokens
          : typeof body.max_completion_tokens === 'number'
            ? body.max_completion_tokens
            : config.inferenceMaxOutputTokens;
      const maxOutputTokens = Math.min(
        Math.max(1, Math.floor(requestedMax)),
        config.inferenceMaxOutputTokens,
      );
      const tokenReserve = Math.min(
        config.inferenceDefaultReserveTokens,
        Math.max(maxOutputTokens * 2, 500),
      );

      const reservation = await reserveInferenceQuota({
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
      });

      const stream = body.stream === true;
      const baseBody: Record<string, unknown> =
        typeof rawBody === 'object' && rawBody && !Array.isArray(rawBody)
          ? { ...(rawBody as Record<string, unknown>) }
          : {};
      delete baseBody.max_completion_tokens;
      const upstreamPayload = {
        ...baseBody,
        model,
        stream,
        n: 1,
        max_tokens: maxOutputTokens,
      };

      const upstreamUrl = `${config.llmRouterBaseUrl}/chat/completions`;
      let upstream: Response;
      try {
        upstream = await fetch(upstreamUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.llmRouterApiKey}`,
            'Content-Type': 'application/json',
            Accept: stream ? 'text/event-stream' : 'application/json',
          },
          body: JSON.stringify(upstreamPayload),
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        await safeSettle(app, reservation, 0);
        request.log?.error?.(
          redactForLog({ event: 'funded_upstream_error', error: String(error), model }),
        );
        throw new ApiError('DEPENDENCY_UNAVAILABLE', 'Upstream inference request failed.', 503);
      }

      if (!upstream.ok) {
        const errText = await upstream.text().catch(() => '');
        await safeSettle(app, reservation, 0);
        request.log?.error?.(
          redactForLog({
            event: 'funded_upstream_reject',
            status: upstream.status,
            model,
            body: errText.slice(0, 200),
          }),
        );
        throw new ApiError(
          'DEPENDENCY_UNAVAILABLE',
          `Upstream inference returned ${upstream.status}.`,
          502,
        );
      }

      if (stream && upstream.body) {
        const reader = upstream.body.getReader();
        const sseParser = createSseUsageParser();
        let settledTokens: number | null = null;
        let settled = false;
        const settleOnce = async (tokens: number) => {
          if (settled) return;
          settled = true;
          await safeSettle(app, reservation, tokens);
        };
        const out = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { done, value } = await reader.read();
              if (done) {
                const finalUsage = sseParser.finish();
                if (finalUsage !== null) settledTokens = finalUsage;
                await settleOnce(settledTokens ?? tokenReserve);
                controller.close();
                return;
              }
              const usage = sseParser.push(value);
              if (usage !== null) settledTokens = usage;
              controller.enqueue(value);
            } catch (error) {
              await settleOnce(settledTokens ?? 0);
              controller.error(error);
            }
          },
          async cancel() {
            await reader.cancel().catch(() => undefined);
            await settleOnce(settledTokens ?? 0);
          },
        });

        reply.header('Content-Type', 'text/event-stream; charset=utf-8');
        reply.header('Cache-Control', 'no-cache, no-transform');
        reply.header('x-accessrelay-run-id', runId);
        return reply.code(200).send(out);
      }

      let json: {
        usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
      };
      try {
        json = (await upstream.json()) as {
          usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
        };
      } catch (error) {
        await safeSettle(app, reservation, 0);
        request.log?.error?.(
          redactForLog({ event: 'funded_upstream_invalid_json', error: String(error), model }),
        );
        throw new ApiError('DEPENDENCY_UNAVAILABLE', 'Upstream inference returned invalid JSON.', 502);
      }
      const settled =
        typeof json.usage?.total_tokens === 'number'
          ? json.usage.total_tokens
          : typeof json.usage?.prompt_tokens === 'number' && typeof json.usage?.completion_tokens === 'number'
            ? json.usage.prompt_tokens + json.usage.completion_tokens
            : tokenReserve;
      await safeSettle(app, reservation, settled);

      reply.header('x-accessrelay-run-id', runId);
      return reply.code(200).send(json);
    });
  };
}

async function safeSettle(
  app: { db: import('../db.js').Db },
  reservation: QuotaReservation,
  settledTokens: number,
): Promise<void> {
  try {
    await settleInferenceQuota({ db: app.db, reservation, settledTokens });
  } catch {
    // Settlement failure is logged by caller paths; avoid masking the user response.
  }
}

function requestOrigin(request: FastifyRequest): string | null {
  const origin = request.headers.origin;
  if (typeof origin === 'string' && origin.trim()) return origin.replace(/\/$/, '');
  return null;
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

function publicApiBase(request: FastifyRequest): string {
  const proto = (request.headers['x-forwarded-proto'] as string) || 'http';
  const host = request.headers['x-forwarded-host'] || request.headers.host || '127.0.0.1:8787';
  return `${proto}://${host}`.replace(/\/$/, '');
}

export function inferenceDisabledEnvelope(requestId: string) {
  return errorEnvelope('DEPENDENCY_UNAVAILABLE', 'Funded inference is disabled.', requestId);
}
