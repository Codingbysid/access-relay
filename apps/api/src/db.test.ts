import { describe, expect, it } from 'vitest';
import { createPool } from './db.js';

describe('createPool', () => {
  it('skips SSL for localhost URLs', () => {
    const pool = createPool('postgres://user:pass@localhost:5432/accessrelay');
    expect(pool.options.ssl).toBeUndefined();
    void pool.end();
  });

  it('enables TLS without CA verification for remote URLs', () => {
    const pool = createPool('postgres://user:pass@db.example.supabase.co:5432/postgres');
    expect(pool.options.ssl).toEqual({ rejectUnauthorized: false });
    void pool.end();
  });
});
