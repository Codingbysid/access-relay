import { describe, expect, it } from 'vitest';
import { generateEmailBody } from './email-draft.js';
import type { PlannerNeed, PlannerStop } from '../types.js';
import type { EvidenceAssessment } from '@accessrelay/access-engine';

const stop: PlannerStop = {
  id: 's1',
  label: 'IME',
  officialWebsiteUrl: 'https://indianmusicexperience.org/',
  useOfficialWebsite: false,
};

const needs: PlannerNeed[] = [
  { id: 'need-step', kind: 'step_free', level: 'required' },
  { id: 'need-width', kind: 'min_clear_width_cm', level: 'required', value: 85 },
  { id: 'need-other', kind: 'unassessed', level: 'preference', text: 'Need level drop-off near entrance (CANARY_PRIVATE_85CM)' },
];

const assessment: EvidenceAssessment = {
  venueId: 'ime',
  evaluatedAt: '2026-12-12T00:00:00.000Z',
  status: 'unknown',
  checks: [
    { requirementId: 'need-step', status: 'unknown', reasonCode: 'MISSING_EVIDENCE', claimIndices: [] },
    { requirementId: 'need-width', status: 'unknown', reasonCode: 'MISSING_EVIDENCE', claimIndices: [] },
    { requirementId: 'need-other', status: 'unknown', reasonCode: 'UNSUPPORTED_REQUIREMENT', claimIndices: [] },
  ],
  caveats: [],
};

const result = {
  status: 'success' as const,
  assessment,
  contactEmail: 'specialprojects@indianmusicexpereice.org',
};

describe('generateEmailBody privacy', () => {
  it('omits canary notes and 85 cm when opt-in is off', () => {
    const body = generateEmailBody(stop, result, needs, false);
    expect(body).not.toContain('CANARY_PRIVATE_85CM');
    expect(body).not.toContain('85 cm');
    expect(body).toContain('Minimum clear doorway width');
  });

  it('includes canary and 85 cm once when opt-in is on', () => {
    const body = generateEmailBody(stop, result, needs, true);
    expect(body).toContain('CANARY_PRIVATE_85CM');
    expect(body).toContain('85 cm');
    expect(body).not.toMatch(/For context, the access features I require are/);
    expect(body.match(/85 cm/g)?.length).toBe(1);
    expect(body.match(/CANARY_PRIVATE_85CM/g)?.length).toBe(1);
  });
});
