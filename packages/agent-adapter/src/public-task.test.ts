import { describe, expect, it } from 'vitest';
import { buildPublicResearchTask } from './public-task.js';

describe('buildPublicResearchTask', () => {
  it('builds an allowlisted public request with no private fields', () => {
    const task = buildPublicResearchTask({
      venueId: 'museum-demo',
      visitDate: '2026-12-08',
      destinationOrigin: 'http://localhost:8081',
      networkName: 'museum_access',
    });
    expect(task.requestText).toBe(
      'Return published access facts for museum-demo for 2026-12-08.',
    );
    expect(task.networkUrl).toBe('http://localhost:8081/museum_access');
    expect(JSON.stringify(task)).not.toMatch(/requirement|prompt|diagnosis/i);
  });

  it('rejects malformed public fields', () => {
    expect(() =>
      buildPublicResearchTask({
        venueId: 'museum-demo',
        visitDate: '08-12-2026',
        destinationOrigin: 'http://localhost:8081',
        networkName: 'museum_access',
      }),
    ).toThrow(/visitDate/);
  });
});
