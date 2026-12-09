#!/usr/bin/env node
/**
 * Replace ACCESSRELAY_API_HOST placeholders in Vercel configs before deploy.
 *
 * Reads (first match wins for the API host):
 *   ACCESSRELAY_API_HOST  — hostname only, e.g. accessrelay-api-xxxxx-uc.a.run.app
 *   PUBLIC_API_BASE_URL   — full URL; host is extracted
 *
 * Usage:
 *   PUBLIC_API_BASE_URL=https://….run.app node scripts/prepare-hosting.mjs
 *   node scripts/prepare-hosting.mjs --check   # fail if placeholders remain
 *   node scripts/prepare-hosting.mjs --production  # require https public origins
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const envText = await readFile(path.join(root, '.env'), 'utf8');
  for (const line of envText.split(/\n/)) {
    if (!line || line.trim().startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1);
    if (k && !(k in process.env)) process.env[k] = v;
  }
} catch {
  // optional local .env
}

const PLACEHOLDER = 'ACCESSRELAY_API_HOST';

const VERCEL_CONFIGS = [
  'apps/coordinator/vercel.json',
  'apps/venue-site/vercel.json',
  'deploy/vercel/museum.json',
  'deploy/vercel/cafes.json',
];

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const production = args.has('--production') || process.env.HOSTING_MODE === 'production';

function apiHostFromEnv() {
  const explicit = process.env.ACCESSRELAY_API_HOST?.trim();
  if (explicit) {
    return explicit.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  }
  const base = process.env.PUBLIC_API_BASE_URL?.trim();
  if (!base) {
    throw new Error(
      'Set ACCESSRELAY_API_HOST (hostname) or PUBLIC_API_BASE_URL (https://…/ ) before prepare-hosting.',
    );
  }
  let url;
  try {
    url = new URL(base);
  } catch {
    throw new Error(`PUBLIC_API_BASE_URL is not a valid URL: ${base}`);
  }
  if (production && url.protocol !== 'https:') {
    throw new Error(`PUBLIC_API_BASE_URL must be https for production (got ${base}).`);
  }
  return url.host;
}

function assertProductionOrigins() {
  const required = [
    'PUBLIC_COORDINATOR_ORIGIN',
    'PUBLIC_MUSEUM_ORIGIN',
    'PUBLIC_CAFES_ORIGIN',
    'PUBLIC_API_BASE_URL',
  ];
  for (const name of required) {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`Missing ${name} for production hosting.`);
    if (!value.startsWith('https://')) {
      throw new Error(`${name} must be https for production (got ${value}).`);
    }
    if (/localhost|127\.0\.0\.1|\.example\b/i.test(value)) {
      throw new Error(`${name} must not use localhost or .example hosts in production.`);
    }
  }
  const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim() || process.env.SUPABASE_URL?.trim();
  const supabaseKey =
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      'Set VITE_SUPABASE_URL + VITE_SUPABASE_PUBLISHABLE_KEY (or SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY) for staff builds.',
    );
  }
}

async function main() {
  if (production) assertProductionOrigins();

  if (checkOnly) {
    let remaining = 0;
    for (const rel of VERCEL_CONFIGS) {
      const text = await readFile(path.join(root, rel), 'utf8');
      if (text.includes(PLACEHOLDER)) {
        console.error(`placeholder still present: ${rel}`);
        remaining += 1;
      }
    }
    if (remaining) process.exit(1);
    console.log('prepare-hosting --check: all Vercel configs have a real API host.');
    return;
  }

  const host = apiHostFromEnv();
  for (const rel of VERCEL_CONFIGS) {
    const file = path.join(root, rel);
    const before = await readFile(file, 'utf8');
    if (!before.includes(PLACEHOLDER) && !before.includes(`https://${host}/`)) {
      console.warn(`skip (no placeholder and host already set?): ${rel}`);
      continue;
    }
    const after = before.includes(PLACEHOLDER)
      ? before.split(PLACEHOLDER).join(host)
      : before;
    if (after !== before) {
      await writeFile(file, after);
      console.log(`updated ${rel} → https://${host}/api/…`);
    } else {
      console.log(`unchanged ${rel}`);
    }
  }

  // Copy prepared configs next to built static roots when present (`pnpm agents:build` first).
  const { mkdir } = await import('node:fs/promises');
  for (const [siteRel, srcRel] of [
    ['sites/museum/vercel.json', 'deploy/vercel/museum.json'],
    ['sites/cafes/vercel.json', 'deploy/vercel/cafes.json'],
    ['sites/coordinator/vercel.json', 'apps/coordinator/vercel.json'],
  ]) {
    const dest = path.join(root, siteRel);
    const src = path.join(root, srcRel);
    try {
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, await readFile(src, 'utf8'));
      console.log(`copied → ${siteRel}`);
    } catch (err) {
      console.warn(`could not copy ${siteRel}: ${err instanceof Error ? err.message : err}`);
    }
  }

  console.log(`ACCESSRELAY_API_HOST=${host}`);
  console.log('Order: set HTTPS PUBLIC_* → pnpm agents:build → pnpm hosting:prepare → vercel deploy.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
