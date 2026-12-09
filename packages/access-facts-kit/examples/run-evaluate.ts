import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluate,
  validateAccessSnapshot,
  validateRequirementProfile,
  type AccessSnapshot,
  type RequirementProfile,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const snapshot = JSON.parse(
  await readFile(join(here, 'fixtures/minimal-snapshot.json'), 'utf8'),
) as AccessSnapshot;
const profile = JSON.parse(
  await readFile(join(here, 'fixtures/minimal-profile.json'), 'utf8'),
) as RequirementProfile;

const snapCheck = validateAccessSnapshot(snapshot);
if (!snapCheck.ok) {
  console.error('Snapshot validation failed:', snapCheck.issues);
  process.exit(1);
}
const profileCheck = validateRequirementProfile(profile);
if (!profileCheck.ok) {
  console.error('Profile validation failed:', profileCheck.issues);
  process.exit(1);
}

const evaluationTime = '2026-12-08T10:00:00.000Z';
const assessments = evaluate(profile, snapshot, evaluationTime);
console.log(JSON.stringify({ evaluationTime, assessments }, null, 2));
