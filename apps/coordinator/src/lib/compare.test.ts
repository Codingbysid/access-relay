import { describe, expect, it } from 'vitest';
import { meetingAlternatives, overallStatus } from './compare.js';
import type { Assessment } from '@accessrelay/contracts';

function assessment(visitOptionId: string, status: Assessment['status']): Assessment {
  return {
    venueId: 'museum-demo',
    revision: 1,
    visitOptionId,
    status,
    checks: [],
    evaluatedAt: '2026-12-08T10:00:00.000Z',
    limitations: [],
  };
}

describe('overallStatus (alternative visit options)', () => {
  it('returns meets when any option meets', () => {
    expect(
      overallStatus([
        assessment('opt-main-lift', 'conflicts'),
        assessment('opt-ground', 'meets'),
      ]),
    ).toBe('meets');
  });

  it('returns unknown when nothing meets but something is unknown', () => {
    expect(
      overallStatus([
        assessment('opt-main-lift', 'conflicts'),
        assessment('opt-ground', 'unknown'),
      ]),
    ).toBe('unknown');
  });

  it('returns conflicts only when every option conflicts', () => {
    expect(
      overallStatus([
        assessment('opt-main-lift', 'conflicts'),
        assessment('opt-ground', 'conflicts'),
      ]),
    ).toBe('conflicts');
  });
});

describe('meetingAlternatives', () => {
  it('surfaces meeting options when another conflicts', () => {
    const alts = meetingAlternatives([
      assessment('opt-main-lift', 'conflicts'),
      assessment('opt-ground', 'meets'),
    ]);
    expect(alts.map((item) => item.visitOptionId)).toEqual(['opt-ground']);
  });
});
