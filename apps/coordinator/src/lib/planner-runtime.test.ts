import { describe, expect, it } from 'vitest';
import { publicResearchBody } from './planner-runtime.js';

describe('publicResearchBody', () => {
  it('keeps only allowlisted public fields', () => {
    const body = publicResearchBody({
      officialWebsiteUrl: ' https://museum.example/access ',
      venueName: 'City Museum',
      placeId: 'ChIJ1',
      visitDate: '2026-12-11',
      ...({
        requirements: '85 cm wheelchair',
        diagnosis: 'private',
        clearWidthCm: '90',
      } as object),
    } as never);
    expect(body).toEqual({
      officialWebsiteUrl: 'https://museum.example/access',
      venueName: 'City Museum',
      placeId: 'ChIJ1',
      visitDate: '2026-12-11',
    });
    expect(JSON.stringify(body)).not.toMatch(/wheelchair|diagnosis|clearWidth/i);
  });
});
