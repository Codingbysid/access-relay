import type { Db, DbClient } from '../db.js';
import { withTransaction } from '../db.js';
import { ApiError } from '../errors.js';

export type QuotaReservation = {
  sessionId: string;
  runId: string;
  tokenReserve: number;
  dailyBucketId: string;
  inflightBucketId: string;
  runTokensBucketId: string;
  runRegistered: boolean;
};

function dailyBucketId(now: Date): string {
  return `global:daily:${now.toISOString().slice(0, 10)}`;
}

function inflightBucketId(sessionId: string): string {
  return `session:${sessionId}:inflight`;
}

function runCallsBucketId(sessionId: string, runId: string): string {
  return `run:${sessionId}:${runId}:calls`;
}

function runTokensBucketId(sessionId: string, runId: string): string {
  return `run:${sessionId}:${runId}:tokens`;
}

function nextResetAt(now: Date): Date {
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return reset;
}

/**
 * Atomically reserve concurrency slot, run slot, per-run call/token caps, and daily token budget.
 * Throws DEPENDENCY_UNAVAILABLE (503) if the quota store fails.
 */
export async function reserveInferenceQuota(input: {
  db: Db;
  sessionId: string;
  runId: string;
  maxRuns: number;
  maxConcurrent: number;
  maxCallsPerRun: number;
  maxTokensPerRun: number;
  tokenReserve: number;
  dailyTokenLimit: number;
  now: Date;
}): Promise<QuotaReservation> {
  const dailyId = dailyBucketId(input.now);
  const inflightId = inflightBucketId(input.sessionId);
  const runCallsId = runCallsBucketId(input.sessionId, input.runId);
  const runTokensId = runTokensBucketId(input.sessionId, input.runId);
  const resetAt = nextResetAt(input.now);
  const sessionBucketResetAt = new Date(input.now.getTime() + 24 * 60 * 60 * 1000);

  try {
    // Best-effort retention; never blocks a reserve on cleanup failure.
    void maybeCleanupExpiredQuotaRows(input.db, input.now).catch(() => undefined);

    return await withTransaction(input.db, async (client) => {
      await ensureBucket(client, dailyId, resetAt, input.now);
      await ensureBucket(client, inflightId, sessionBucketResetAt, input.now);
      await ensureBucket(client, runCallsId, sessionBucketResetAt, input.now);
      await ensureBucket(client, runTokensId, sessionBucketResetAt, input.now);

      const inflight = await client.query<{ reserved_tokens: string }>(
        `UPDATE inference_budgets
         SET reserved_tokens = reserved_tokens + 1
         WHERE bucket_id = $1 AND reserved_tokens < $2
         RETURNING reserved_tokens`,
        [inflightId, input.maxConcurrent],
      );
      if ((inflight.rowCount ?? 0) === 0) {
        throw new ApiError(
          'RATE_LIMITED',
          `Session concurrency limit of ${input.maxConcurrent} inference requests reached.`,
          429,
          { reason: 'session_concurrency' },
        );
      }

      const runExists = await client.query(
        `SELECT 1 FROM inference_session_runs WHERE session_id = $1 AND run_id = $2`,
        [input.sessionId, input.runId],
      );
      let runRegistered = false;
      if ((runExists.rowCount ?? 0) === 0) {
        const runCount = await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM inference_session_runs WHERE session_id = $1`,
          [input.sessionId],
        );
        const count = Number(runCount.rows[0]?.count ?? '0');
        if (count >= input.maxRuns) {
          throw new ApiError('RATE_LIMITED', `Session run limit of ${input.maxRuns} reached.`, 429);
        }
        await client.query(
          `INSERT INTO inference_session_runs (session_id, run_id) VALUES ($1, $2)`,
          [input.sessionId, input.runId],
        );
        runRegistered = true;
      }

      const runCalls = await client.query<{ reserved_tokens: string }>(
        `UPDATE inference_budgets
         SET reserved_tokens = reserved_tokens + 1
         WHERE bucket_id = $1
           AND reset_at > $2::timestamptz
           AND reserved_tokens < $3
         RETURNING reserved_tokens`,
        [runCallsId, input.now.toISOString(), input.maxCallsPerRun],
      );
      if ((runCalls.rowCount ?? 0) === 0) {
        throw new ApiError(
          'RATE_LIMITED',
          `Run call limit of ${input.maxCallsPerRun} reached.`,
          429,
        );
      }

      const runTokens = await client.query<{ reserved_tokens: string }>(
        `UPDATE inference_budgets
         SET reserved_tokens = reserved_tokens + $2
         WHERE bucket_id = $1
           AND reset_at > $3::timestamptz
           AND reserved_tokens + $2 <= $4
         RETURNING reserved_tokens`,
        [runTokensId, input.tokenReserve, input.now.toISOString(), input.maxTokensPerRun],
      );
      if ((runTokens.rowCount ?? 0) === 0) {
        throw new ApiError(
          'RATE_LIMITED',
          `Run token limit of ${input.maxTokensPerRun} reached.`,
          429,
        );
      }

      const daily = await client.query<{ reserved_tokens: string }>(
        `UPDATE inference_budgets
         SET reserved_tokens = reserved_tokens + $2
         WHERE bucket_id = $1
           AND reset_at > $3::timestamptz
           AND reserved_tokens + $2 <= $4
         RETURNING reserved_tokens`,
        [dailyId, input.tokenReserve, input.now.toISOString(), input.dailyTokenLimit],
      );
      if ((daily.rowCount ?? 0) === 0) {
        // Roll back inflight and run buckets via transaction abort.
        throw new ApiError('RATE_LIMITED', 'Global daily funded-inference token limit reached.', 429);
      }

      return {
        sessionId: input.sessionId,
        runId: input.runId,
        tokenReserve: input.tokenReserve,
        dailyBucketId: dailyId,
        inflightBucketId: inflightId,
        runTokensBucketId: runTokensId,
        runRegistered,
      };
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      'DEPENDENCY_UNAVAILABLE',
      'Quota store unavailable; funded inference refused.',
      503,
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }
}

export async function settleInferenceQuota(input: {
  db: Db;
  reservation: QuotaReservation;
  settledTokens: number;
}): Promise<void> {
  const settled = Math.max(0, Math.min(input.settledTokens, input.reservation.tokenReserve));
  const release = input.reservation.tokenReserve - settled;
  try {
    await withTransaction(input.db, async (client) => {
      await client.query(
        `UPDATE inference_budgets
         SET reserved_tokens = GREATEST(reserved_tokens - 1, 0)
         WHERE bucket_id = $1`,
        [input.reservation.inflightBucketId],
      );
      await settleTokenBucket(client, input.reservation.dailyBucketId, release, settled);
      await settleTokenBucket(client, input.reservation.runTokensBucketId, release, settled);
    });
  } catch (error) {
    throw new ApiError(
      'DEPENDENCY_UNAVAILABLE',
      'Quota store unavailable while settling usage.',
      503,
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }
}

async function settleTokenBucket(
  client: DbClient,
  bucketId: string,
  release: number,
  settled: number,
): Promise<void> {
  if (release > 0) {
    await client.query(
      `UPDATE inference_budgets
       SET reserved_tokens = GREATEST(reserved_tokens - $2, 0),
           settled_tokens = settled_tokens + $3
       WHERE bucket_id = $1`,
      [bucketId, release, settled],
    );
  } else {
    await client.query(
      `UPDATE inference_budgets
       SET settled_tokens = settled_tokens + $2
       WHERE bucket_id = $1`,
      [bucketId, settled],
    );
  }
}

async function ensureBucket(
  client: DbClient,
  bucketId: string,
  resetAt: Date,
  now: Date,
): Promise<void> {
  await client.query(
    `INSERT INTO inference_budgets (bucket_id, reserved_tokens, settled_tokens, reset_at)
     VALUES ($1, 0, 0, $2::timestamptz)
     ON CONFLICT (bucket_id) DO UPDATE
       SET reserved_tokens = CASE WHEN inference_budgets.reset_at <= $3::timestamptz THEN 0 ELSE inference_budgets.reserved_tokens END,
           settled_tokens = CASE WHEN inference_budgets.reset_at <= $3::timestamptz THEN 0 ELSE inference_budgets.settled_tokens END,
           reset_at = CASE WHEN inference_budgets.reset_at <= $3::timestamptz THEN EXCLUDED.reset_at ELSE inference_budgets.reset_at END`,
    [bucketId, resetAt.toISOString(), now.toISOString()],
  );
}

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
let lastCleanupAtMs = 0;

export type QuotaCleanupResult = {
  budgetsDeleted: number;
  sessionRunsDeleted: number;
};

/**
 * Opportunistic retention cleanup (at most once per hour per process).
 * Deletes expired inference budget buckets and old session-run rows.
 */
export async function maybeCleanupExpiredQuotaRows(
  db: Db,
  now: Date = new Date(),
): Promise<QuotaCleanupResult | null> {
  const nowMs = now.getTime();
  if (nowMs - lastCleanupAtMs < CLEANUP_INTERVAL_MS) {
    return null;
  }
  lastCleanupAtMs = nowMs;
  return cleanupExpiredQuotaRows(db, now);
}

/** Testable cleanup that always runs (no throttle). */
export async function cleanupExpiredQuotaRows(
  db: Db,
  now: Date = new Date(),
): Promise<QuotaCleanupResult> {
  const cutoff = new Date(now.getTime() - RETENTION_MS).toISOString();
  try {
    const budgets = await db.query(
      `DELETE FROM inference_budgets
       WHERE reset_at < $1::timestamptz
       RETURNING bucket_id`,
      [cutoff],
    );
    const runs = await db.query(
      `DELETE FROM inference_session_runs
       WHERE created_at < $1::timestamptz
       RETURNING session_id`,
      [cutoff],
    );
    return {
      budgetsDeleted: budgets.rowCount ?? 0,
      sessionRunsDeleted: runs.rowCount ?? 0,
    };
  } catch (error) {
    throw new ApiError(
      'DEPENDENCY_UNAVAILABLE',
      'Quota store unavailable while cleaning expired rows.',
      503,
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }
}

/** Reset cleanup throttle — for tests only. */
export function resetQuotaCleanupThrottleForTests(): void {
  lastCleanupAtMs = 0;
}
