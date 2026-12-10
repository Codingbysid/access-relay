import pg from 'pg';

const { Pool } = pg;

export type Db = pg.Pool;
export type DbClient = pg.PoolClient;

/**
 * Build a pg Pool for local and hosted Postgres (Supabase / Cloud SQL).
 * Remote hosts need TLS; Supabase presents a chain that fails default verify-full
 * under newer `pg`/`pg-connection-string`, so we opt into rejectUnauthorized:false
 * for non-local URLs while still requiring encryption.
 */
export function createPool(databaseUrl: string): Db {
  const remote = !/localhost|127\.0\.0\.1/i.test(databaseUrl);
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    ssl: remote ? { rejectUnauthorized: false } : undefined,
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
