import { describe, expect, it, vi } from 'vitest';
import { runTier2WebSearchFallback } from './web-search-fallback.js';

describe('runTier2WebSearchFallback', () => {
  it('returns null when inputs are incomplete', async () => {
    const fetchImpl = vi.fn();
    expect(
      await runTier2WebSearchFallback({
        venueName: 'Tate Modern',
        missingNeeds: [],
        apiKey: 'test-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('drops all claims when groundingChunks is empty', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify([
                    {
                      needKey: 'doorway_width',
                      summary: 'Main entrance door is reportedly 90 cm wide.',
                      sourceIndex: 0,
                      publishedDate: '2026-08-01',
                    },
                  ]),
                },
              ],
            },
            groundingMetadata: {
              groundingChunks: [],
            },
          },
        ],
      }),
    );

    const result = await runTier2WebSearchFallback({
      venueName: 'Tate Modern',
      missingNeeds: ['doorway_width'],
      apiKey: 'test-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toBeNull();
  });

  it('caps findings at third_party_web / needs_confirmation and returns searchEntryPointHtml', async () => {
    const chipHtml = '<div class="chip">Google Search</div>';
    const fetchImpl = vi.fn(async () =>
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '```json\n' +
                    JSON.stringify([
                      {
                        needKey: 'accessible_toilet',
                        summary: 'Visitors note an accessible toilet on the ground floor.',
                        sourceIndex: 0,
                        publishedDate: '2026-05-01',
                      },
                      {
                        needKey: 'not_requested_key',
                        summary: 'Should be ignored.',
                        sourceIndex: 0,
                      },
                    ]) +
                    '\n```',
                },
              ],
            },
            groundingMetadata: {
              groundingChunks: [
                {
                  web: {
                    uri: 'https://www.accessable.co.uk/tate-modern',
                    title: 'AccessAble — Tate Modern',
                  },
                },
              ],
              searchEntryPoint: {
                renderedContent: chipHtml,
              },
            },
          },
        ],
      }),
    );

    const result = await runTier2WebSearchFallback({
      venueName: 'Tate Modern',
      cityOrAddress: 'London',
      missingNeeds: ['accessible_toilet'],
      apiKey: 'test-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).not.toBeNull();
    expect(result!.findings).toHaveLength(1);
    const finding = result!.findings[0]!;
    expect(finding.needKey).toBe('accessible_toilet');
    expect(finding.sourceTier).toBe('third_party_web');
    expect(finding.status).toBe('needs_confirmation');
    expect(finding.source.domain).toBe('accessable.co.uk');
    expect(finding.source.url).toBe('https://www.accessable.co.uk/tate-modern');
    expect(finding.source.ageLabel).not.toBe('Date unknown');
    expect(result!.searchEntryPointHtml).toBe(chipHtml);
  });

  it('drops oversized searchEntryPointHtml above 32 KB', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify([
                    { needKey: 'lift', summary: 'Two lifts serve all floors.', sourceIndex: 0 },
                  ]),
                },
              ],
            },
            groundingMetadata: {
              groundingChunks: [{ web: { uri: 'https://example.org/lift', title: 'Lift Guide' } }],
              searchEntryPoint: { renderedContent: 'x'.repeat(33_000) },
            },
          },
        ],
      }),
    );

    const result = await runTier2WebSearchFallback({
      venueName: 'Test Venue',
      missingNeeds: ['lift'],
      apiKey: 'test-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).not.toBeNull();
    expect(result!.searchEntryPointHtml).toBeNull();
  });

  it('returns null gracefully on upstream HTTP failure or thrown error', async () => {
    const httpErrFetch = vi.fn(async () => new Response('boom', { status: 500 }));
    expect(
      await runTier2WebSearchFallback({
        venueName: 'Test Venue',
        missingNeeds: ['parking'],
        apiKey: 'test-key',
        fetchImpl: httpErrFetch as unknown as typeof fetch,
      }),
    ).toBeNull();

    const throwFetch = vi.fn(async () => {
      throw new Error('timeout');
    });
    expect(
      await runTier2WebSearchFallback({
        venueName: 'Test Venue',
        missingNeeds: ['parking'],
        apiKey: 'test-key',
        fetchImpl: throwFetch as unknown as typeof fetch,
      }),
    ).toBeNull();
  });
});
