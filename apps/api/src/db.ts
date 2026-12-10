import pg from 'pg';

const { Pool } = pg;

export type Db = pg.Pool;
export type DbClient = pg.PoolClient;

function isLocalDatabaseUrl(databaseUrl: string): boolean {
  return /localhost|127\.0\.0\.1/i.test(databaseUrl);
}

/**
 * Build a pg Pool for local and hosted Postgres.
 * Hosted URLs (Supabase/Cloud SQL) need TLS. Supabase's cert chain fails
 * Node's default verify-full, so remote pools encrypt without CA verification.
 */
export function createPool(databaseUrl: string): Db {
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    ssl: isLocalDatabaseUrl(databaseUrl) ? undefined : { rejectUnauthorized: false },
  });
}

export async function withTransaction<T>(
  pool: Db,
  work: (client: DbClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Keep the original error.
    }
    throw error;
  } finally {
    client.release();
  }
}
