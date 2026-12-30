import { describe, expect, it } from 'vitest';
import type { EvidenceAssessment } from '@accessrelay/access-engine';
import {
  filterUnacceptedGaps,
  isWebFindingAccepted,
  toggleWebFindingDecision,
  type WebFallbackDecisionMap,
} from './web-fallback-decisions.js';
import { generateEmailBody } from './email-draft.js';
import type { PlannerNeed, PlannerStop } from '../types.js';

describe('web-fallback-decisions', () => {
  it('filters accepted gaps out and restores them when toggled back to ask_venue', () => {
    const gaps = [
      { id: '1', needKey: 'accessible_toilet' },
      { id: '2', needKey: 'doorway_width' },
      { id: '3' },
    ];

    let decisions: WebFallbackDecisionMap = {};
    expect(filterUnacceptedGaps(gaps, decisions, 'stop-1')).toHaveLength(3);

    decisions = toggleWebFindingDecision(decisions, 'stop-1', 'accessible_toilet', 'accept_skip_email');
    expect(isWebFindingAccepted(decisions, 'stop-1', 'accessible_toilet')).toBe(true);
    expect(isWebFindingAccepted(decisions, 'stop-2', 'accessible_toilet')).toBe(false);
    expect(filterUnacceptedGaps(gaps, decisions, 'stop-1').map((g) => g.id)).toEqual(['2', '3']);

    decisions = toggleWebFindingDecision(decisions, 'stop-1', 'accessible_toilet', 'ask_venue');
    expect(isWebFindingAccepted(decisions, 'stop-1', 'accessible_toilet')).toBe(false);
    expect(filterUnacceptedGaps(gaps, decisions, 'stop-1')).toHaveLength(3);
  });

  it('omits accepted Tier-2 needs from Step 5 email drafts and restores when reverted', () => {
    const stop: PlannerStop = {
      id: 'stop-tate',
      label: 'Tate Modern',
      address: 'Bankside, London, UK',
      useOfficialWebsite: false,
    };
    const needs: PlannerNeed[] = [
      { id: 'n-toilet', kind: 'toilet', feature: 'present', level: 'required' },
      { id: 'n-width', kind: 'min_clear_width_cm', value: 85, level: 'required' },
    ];
    const assessment = {
      status: 'unknown',
      checks: [
        { requirementId: 'n-toilet', status: 'unknown', reasonCode: 'MISSING_FACT', claimIndices: [] },
        { requirementId: 'n-width', status: 'unknown', reasonCode: 'MISSING_FACT', claimIndices: [] },
      ],
      caveats: [],
    } as unknown as EvidenceAssessment;
    const result = { status: 'success' as const, assessment, contactEmail: 'info@tate.org.uk' };

    const defaultBody = generateEmailBody(stop, result, needs, false, {});
    expect(defaultBody).toContain('Wheelchair-accessible toilet');
    expect(defaultBody).toContain('Minimum clear doorway width');

    const acceptedDecisions = toggleWebFindingDecision(
      {},
      stop.id,
      'accessible_toilet',
      'accept_skip_email',
    );
    const filteredBody = generateEmailBody(stop, result, needs, false, acceptedDecisions);
    expect(filteredBody).not.toContain('Wheelchair-accessible toilet');
    expect(filteredBody).toContain('Minimum clear doorway width');

    // Also omitted when personal opt-in is enabled
    const filteredPersonalBody = generateEmailBody(stop, result, needs, true, acceptedDecisions);
    expect(filteredPersonalBody).not.toContain('Wheelchair-accessible toilet');
    expect(filteredPersonalBody).toContain('85 cm');

    const revertedDecisions = toggleWebFindingDecision(
      acceptedDecisions,
      stop.id,
      'accessible_toilet',
      'ask_venue',
    );
    const restoredBody = generateEmailBody(stop, result, needs, false, revertedDecisions);
    expect(restoredBody).toContain('Wheelchair-accessible toilet');
  });
});
