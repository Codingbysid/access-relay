#!/usr/bin/env node
/**
 * One-shot: link a Supabase auth user id to demo venue memberships.
 * Usage: USER_ID=<uuid> node scripts/link-demo-staff.mjs
 */
import pg from 'pg';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  for (const line of readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
    if (!line || line.trim().startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1);
    if (k && !(k in process.env)) process.env[k] = v;
  }
} catch {
  // optional
}

const subject = process.env.USER_ID?.trim();
const databaseUrl = process.env.DATABASE_URL?.trim();
if (!subject || !databaseUrl) {
  console.error('Set USER_ID and DATABASE_URL');
  process.exit(1);
}

const remote = !/localhost|127\.0\.0\.1/i.test(databaseUrl);
const pool = new pg.Pool({
  connectionString: databaseUrl,
  ssl: remote ? { rejectUnauthorized: false } : undefined,
});

const client = await pool.connect();
try {
  const venues = await client.query(
    `SELECT id, public_id FROM venues WHERE public_id IN ('museum-demo','cafe-riverside','cafe-market')`,
  );
  for (const row of venues.rows) {
    await client.query(
      `INSERT INTO venue_memberships (auth_subject, venue_id, role)
       VALUES ($1, $2, 'publisher')
       ON CONFLICT (auth_subject, venue_id) DO UPDATE SET role = EXCLUDED.role`,
      [subject, row.id],
    );
    console.log('linked', row.public_id);
  }
  const check = await client.query(
    `SELECT v.public_id, m.role
     FROM venue_memberships m
     JOIN venues v ON v.id = m.venue_id
     WHERE m.auth_subject = $1
     ORDER BY v.public_id`,
    [subject],
  );
  console.log(JSON.stringify(check.rows));
} finally {
  client.release();
  await pool.end();
}
