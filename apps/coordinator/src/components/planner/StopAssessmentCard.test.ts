import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { VenueEvidenceRecord } from '@accessrelay/contracts';
import { assessStop, brandWideCaveat, researchedForStop } from '../../lib/stop-assessment.js';
import type { PlannerNeed, PlannerStop, StopVisit } from '../../types.js';
import { StopAssessmentCard } from './StopAssessmentCard.js';
import type { StopResult } from './Step4ConsentResearch.js';

const NOW = '2026-12-12T09:00:00.000Z';

const stop: PlannerStop = {
  id: 's1',
  label: 'Museum',
  placeId: 'place-1',
  officialWebsiteUrl: 'https://museum.example/visit',
  useOfficialWebsite: false,
};

const visit: StopVisit = {
  stopId: 's1',
  date: '2026-12-13',
  startTime: '10:00',
  endTime: '12:00',
  timeZone: 'UTC',
};

const unknownNeeds: PlannerNeed[] = [
  { id: 'need-step', kind: 'step_free', level: 'unknown' },
  { id: 'need-lift', kind: 'lift', level: 'unknown' },
];

const requiredStep: PlannerNeed[] = [{ id: 'need-step', kind: 'step_free', level: 'required' }];

function record(over: Partial<VenueEvidenceRecord> = {}): VenueEvidenceRecord {
  return {
    schemaVersion: '1.0',
    displayName: 'Museum',
    formattedAddress: 'Somewhere',
    retrievedAt: NOW,
    websiteUri: stop.officialWebsiteUrl,
    claims: [],
    ...over,
  };
}

function success(over: Partial<Extract<StopResult, { status: 'success' }>> = {}): StopResult {
  return {
    status: 'success',
    record: record(),
    researchedFor: researchedForStop(stop, visit),
    contactEmail: null,
    contactPageUrl: null,
    warnings: [],
    extractionMode: 'none',
    retrievedAt: NOW,
    researchPath: 'agent-graph',
    emailDomainMatchesWebsite: null,
    ...over,
  };
}

function renderCard(input: {
  stop?: PlannerStop;
  needs: PlannerNeed[];
  result: StopResult;
}): string {
  const current = input.stop ?? stop;
  const view = assessStop({
    stop: current,
    result: input.result.status === 'success' ? input.result : { status: 'success', record: record() },
    needs: input.needs,
    visit,
    evaluationTime: NOW,
  });
  return renderToStaticMarkup(
    createElement(StopAssessmentCard, {
      stop: current,
      index: 0,
      visit,
      result: input.result,
      view,
      needs: input.needs,
      staffReplies: [],
      onRetry: () => undefined,
    }),
  );
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('StopAssessmentCard edge states', () => {
  it('shows the empty-needs hint and its test id when every need is I don’t know', () => {
    const html = renderCard({ needs: unknownNeeds, result: success() });
    expect(html).toContain('data-testid="no-needs-selected-hint"');
    expect(html).toContain(
      'No specific access requirements were selected in Step 3 — go back to Step 3 to check individual needs.',
    );
    expect(html).not.toContain('need-breakdown__row');
  });

  it('renders the brand-wide homepage warning once, not again in the caveats list', () => {
    const brandStop: PlannerStop = { ...stop, websiteIsBrandWide: true };
    const html = renderCard({ stop: brandStop, needs: requiredStep, result: success() });
    expect(count(html, 'brand-wide homepage')).toBe(1);
    expect(html).toContain('The website listed for Museum is a brand-wide homepage.');
    expect(html).not.toContain(brandWideCaveat('Museum'));
  });

  it('shows the blocked-site callout and does not fall back to the empty-extraction notice', () => {
    const blocked = success({
      record: record({ fetchStatus: 'blocked_by_site' }),
      warnings: [
        'This website blocks automated access checks (HTTP 403). Open the official website directly or ask venue staff in Step 5.',
      ],
    });
    const html = renderCard({ needs: requiredStep, result: blocked });
    expect(html).toContain('class="research-blocked-notice"');
    expect(html).toContain('role="status"');
    expect(html).toContain('This website blocks automated access checks.');
    expect(html).toContain('the official website');
    expect(html).toContain('href="https://museum.example/visit"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Not checked — website could not be read');
    expect(html).not.toContain('No accessibility claims could be extracted');
  });
});
