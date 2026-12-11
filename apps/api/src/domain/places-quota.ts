import type { Db, DbClient } from '../db.js';
import { withTransaction } from '../db.js';
import { ApiError } from '../errors.js';

export type PlacesQuotaLimits = {
  dailyLimit: number;
  monthlyLimit: number;
  ipLimit: number;
  ipWindowMs: number;
};

function dayBucket(now: Date): string {
  return `places:day:${now.toISOString().slice(0, 10)}`;
}

function monthBucket(now: Date): string {
  return `places:month:${now.toISOString().slice(0, 7)}`;
}

function ipBucket(ip: string, now: Date, windowMs: number): string {
  const windowStart = Math.floor(now.getTime() / windowMs) * windowMs;
  return `places:ip:${ip}:${windowStart}`;
}

async function bump(
  client: DbClient,
  bucketId: string,
  limit: number,
  resetAt: Date,
  onExceeded: () => ApiError,
): Promise<void> {
  await client.query(
    `INSERT INTO places_budgets (bucket_id, hit_count, reset_at)
     VALUES ($1, 0, $2)
     ON CONFLICT (bucket_id) DO NOTHING`,
    [bucketId, resetAt.toISOString()],
  );
  const updated = await client.query<{ hit_count: number }>(
    `UPDATE places_budgets
     SET hit_count = hit_count + 1
     WHERE bucket_id = $1 AND hit_count < $2
     RETURNING hit_count`,
    [bucketId, limit],
  );
  if ((updated.rowCount ?? 0) === 0) {
    throw onExceeded();
  }
}

/**
 * Atomically consume one Places call against daily, monthly, and per-IP windows.
 * Throws 503 if the quota store cannot be used. Never returns success without a write.
 */
export async function consumePlacesQuota(input: {
  db: Db;
  now: Date;
  clientIp: string;
  limits: PlacesQuotaLimits;
}): Promise<void> {
  const dayReset = new Date(Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth(), input.now.getUTCDate() + 1));
  const monthReset = new Date(Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth() + 1, 1));
  const ipReset = new Date(input.now.getTime() + input.limits.ipWindowMs);
  try {
    const quotaExceeded = () =>
      new ApiError(
        'PLACES_QUOTA_EXCEEDED',
        'Place search limit reached for now. You can still enter any venue official website directly.',
        429,
      );
    const ipExceeded = () =>
      new ApiError(
        'RATE_LIMITED',
        'Too many place searches from this browser. You can still enter an official website directly.',
        429,
      );
    await withTransaction(input.db, async (client) => {
      await bump(client, dayBucket(input.now), input.limits.dailyLimit, dayReset, quotaExceeded);
      await bump(client, monthBucket(input.now), input.limits.monthlyLimit, monthReset, quotaExceeded);
      await bump(
        client,
        ipBucket(input.clientIp || 'unknown', input.now, input.limits.ipWindowMs),
        input.limits.ipLimit,
        ipReset,
        ipExceeded,
      );
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      'DEPENDENCY_UNAVAILABLE',
      'Places quota store is unavailable. No Google Places request was sent.',
      503,
    );
  }
}
