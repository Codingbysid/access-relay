import { describe, expect, it } from 'vitest';
import type { EvidenceClaim } from '@accessrelay/contracts';
import { buildExportJson, buildExportTxt, questionsForStop, type ExportInput } from './outing-export.js';
import { assessStop, researchedForStop } from './stop-assessment.js';
import { removeOuting, persistOuting, loadSavedOutings, STORAGE_KEY } from './saved-outings.js';
import { vi } from 'vitest';
import type { PlannerNeed, PlannerStop, SavedOuting, StopVisit } from '../types.js';

const NOW = '2026-12-12T09:00:00.000Z';
const stop: PlannerStop = { id: 's1', label: 'Museum', officialWebsiteUrl: 'https://m.example/', useOfficialWebsite: false };
const visit: StopVisit = { stopId: 's1', date: '2026-12-13', startTime: '10:00', endTime: '12:00', timeZone: 'UTC' };
const claim: EvidenceClaim = {
  venueId: 'm',
  branchName: 'Museum',
  property: 'step_free_entrance',
  value: true,
  state: 'known',
  sourceUrl: 'https://m.example/access',
  sourceType: 'official_website',
  supportingQuote: 'The main entrance is step-free.',
  retrievedAt: NOW,
  observedOrPublishedAt: null,
  verificationState: 'grounded_quote',
};
const needs: PlannerNeed[] = [
  { id: 'need-step', kind: 'step_free', level: 'required' },
  { id: 'need-width', kind: 'min_clear_width_cm', level: 'required', value: 91 },
  { id: 'need-other', kind: 'unassessed', level: 'preference', text: 'CANARY_PRIVATE_NOTE' },
];
const record = { schemaVersion: '1.0' as const, displayName: 'Museum', formattedAddress: 'x', retrievedAt: NOW, claims: [claim] };
const success = { status: 'success' as const, record, contactEmail: 'hello@m.example', researchedFor: researchedForStop(stop, visit) };

function input(redact: boolean): ExportInput {
  const view = assessStop({ stop, result: success, needs, visit, evaluationTime: NOW });
  return {
    area: 'Bengaluru',
    stops: [stop],
    stopVisits: [visit],
    needs,
    researchResults: { s1: success },
    assessments: { s1: view },
    exportedAt: NOW,
    redact,
  };
}

describe('outing export', () => {
  it('TXT uses human labels, never internal ids or reason codes', () => {
    const txt = buildExportTxt(input(false));
    expect(txt).toContain('Step-free access: Meets requirements');
    expect(txt).not.toMatch(/need-step|need-width|MISSING_EVIDENCE|UNSUPPORTED_REQUIREMENT|step_free_entrance/);
    expect(txt).toContain('Actionable Questions to Ask Venue Staff');
    expect(txt).toMatch(/at least 91 cm/);
  });

  it('JSON carries the actionable questions and the personal-data warning', () => {
    const json = buildExportJson(input(false)) as { warnings: string[]; stops: Array<{ actionableQuestionsToAskVenueStaff: unknown[] }> };
    expect(json.stops[0]?.actionableQuestionsToAskVenueStaff.length).toBeGreaterThan(0);
    expect(json.warnings.join(' ')).toMatch(/personal access requirements/);
  });

  it('redacted exports contain no personal needs in TXT or JSON', () => {
    const txt = buildExportTxt(input(true));
    const json = JSON.stringify(buildExportJson(input(true)));
    for (const out of [txt, json]) {
      expect(out).not.toContain('CANARY_PRIVATE_NOTE');
      expect(out).not.toMatch(/91/);
      expect(out).not.toMatch(/2026-12-13|10:00/);
      expect(out).not.toMatch(/Required|Preference/);
    }
    expect(json).not.toContain('yourRequirements');
    expect(json).not.toContain('perNeed');
    expect(txt).toContain('Actionable Questions to Ask Venue Staff');
  });

  it('redacted questions come from published coverage, not needs', () => {
    const qs = questionsForStop(stop, input(true));
    expect(qs.some((q) => /step-free route/.test(q.question))).toBe(false); // covered by a published claim
    expect(qs.some((q) => /toilet/.test(q.question))).toBe(true);
  });
});

describe('saved outings storage', () => {
  it('removes the storage key when the last outing is deleted', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    const outing = { id: 'o1', savedAt: NOW, area: 'a', stops: [], stopVisits: [], needs: [] } satisfies SavedOuting;
    persistOuting(outing);
    persistOuting({ ...outing, id: 'o2' });
    removeOuting('o1');
    expect(store.has(STORAGE_KEY)).toBe(true);
    removeOuting('o2');
    expect(store.has(STORAGE_KEY)).toBe(false);
    expect(loadSavedOutings()).toEqual([]);
    vi.unstubAllGlobals();
  });
});
