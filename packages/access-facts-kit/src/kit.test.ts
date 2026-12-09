import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  evaluate,
  validateAccessSnapshot,
  validateRequirementProfile,
} from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '../examples/fixtures');

describe('access-facts-kit fixtures', () => {
  it('validates and evaluates the minimal publisher fixtures', () => {
    const snapshot = JSON.parse(readFileSync(join(fixtures, 'minimal-snapshot.json'), 'utf8'));
    const profile = JSON.parse(readFileSync(join(fixtures, 'minimal-profile.json'), 'utf8'));
    const snap = validateAccessSnapshot(snapshot);
    const req = validateRequirementProfile(profile);
    if (!snap.ok) expect.fail(snap.issues.join('\n'));
    if (!req.ok) expect.fail(req.issues.join('\n'));
    expect(snap.ok).toBe(true);
    expect(req.ok).toBe(true);
    if (!snap.ok || !req.ok) return;
    const assessments = evaluate(req.value, snap.value, '2026-12-08T10:00:00.000Z');
    expect(assessments.some((item) => item.status === 'meets')).toBe(true);
  });
});
