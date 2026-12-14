import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../errors.js';
import type { AppConfig } from '../config.js';
import {
  classifyUpstreamFetchFailure,
  normalizeSubpageUrl,
  researchVenueFacts,
  selectDistinctSameOriginLinks,
} from './venue-research.js';
import { discoverSameOriginAccessLinks } from '../security/ssrf.js';

function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    databaseUrl: 'postgres://localhost/test',
    supabaseUrl: 'https://example.supabase.co',
    supabasePublishableKey: 'pub',
    supabaseSecretKey: 'secret',
    supabaseJwtIssuer: 'https://example.supabase.co/auth/v1',
    supabaseJwtAudience: 'authenticated',
    publicCoordinatorOrigin: 'http://plan.localhost',
    publicMuseumOrigin: 'http://museum.localhost',
    publicCafesOrigin: 'http://cafes.localhost',
    publicOriginsBootstrap: false,
    allowTestAuth: true,
    port: 8787,
    host: '127.0.0.1',
    nodeEnv: 'test',
    aiEnabled: false,
    llmRouterBaseUrl: '',
    llmRouterApiKey: '',
    llmAllowedModels: ['gemini-2.5-flash'],
    aiGlobalDailyTokenLimit: 1,
    sessionSigningSecret: 'x'.repeat(32),
    inferenceMaxRunsPerSession: 3,
    inferenceMaxConcurrentPerSession: 2,
    inferenceMaxRequestBytes: 1024,
    inferenceMaxOutputTokens: 256,
    inferenceDefaultReserveTokens: 100,
    inferenceMaxCallsPerRun: 2,
    inferenceMaxTokensPerRun: 1000,
    demoSessionRateLimitMax: 10,
    demoSessionRateLimitWindowMs: 60_000,
    googlePlacesApiKey: '',
    ...overrides,
  } as AppConfig;
}

const html = (body: string) =>
  new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' } });

describe('selectDistinctSameOriginLinks', () => {
  const landing = 'https://wellcomecollection.org/visit-us/accessibility';

  it('drops fragments, mailto/tel, external origins and trailing-slash duplicates of the landing page', () => {
    const links = selectDistinctSameOriginLinks(
      [
        '#contact-us',
        '#getting-here-by-public-transport',
        '/visit-us/accessibility#contact-us',
        '/visit-us/accessibility/',
        'https://wellcomecollection.org/visit-us/accessibility?x=1#top',
        'mailto:access@wellcomecollection.org',
        'tel:+442076112222',
        'javascript:void(0)',
        'https://example.org/visit-us/accessibility',
        '/visit-us/getting-here',
        '/visit-us/getting-here/',
        '/visit-us/getting-here#map',
      ],
      landing,
    );
    expect(links).toEqual([
      'https://wellcomecollection.org/visit-us/accessibility?x=1',
      'https://wellcomecollection.org/visit-us/getting-here',
    ]);
    // Fetched as published (only the fragment is removed), so a slash-only page still loads.
    expect(selectDistinctSameOriginLinks(['/visit-us/plan/#top'], landing)).toEqual([
      'https://wellcomecollection.org/visit-us/plan/',
    ]);
  });

  it('keeps distinct same-origin subpages and normalises the landing URL itself', () => {
    expect(
      selectDistinctSameOriginLinks(['/visit-us/accessibility/'], 'https://wellcomecollection.org/visit-us/accessibility/#top'),
    ).toEqual([]);
    expect(selectDistinctSameOriginLinks(['/visit-us/plan'], landing)).toEqual([
      'https://wellcomecollection.org/visit-us/plan',
    ]);
    expect(normalizeSubpageUrl('#x', landing)).toBeNull();
    expect(normalizeSubpageUrl('data:text/html,hi', landing)).toBeNull();
  });

  it('discovery never ranks fragment anchors of the page itself', () => {
    const page = `<a href="#contact-us">Contact us</a><a href="/visit-us/accessibility#getting-here">Getting here</a>
      <a href="/visit-us/accessibility/">Accessibility</a><a href="/visit-us/faqs">FAQs</a>`;
    const found = discoverSameOriginAccessLinks(page, landing, 6);
    expect(found.some((l) => l.includes('#'))).toBe(false);
    expect(selectDistinctSameOriginLinks(found, landing)).toEqual(['https://wellcomecollection.org/visit-us/faqs']);
  });

  it('never fetches fragment-only subpages during research', async () => {
    const fetched: string[] = [];
    const fetchImpl = vi.fn(async (input: string | URL) => {
      fetched.push(String(input));
      return html(
        '<p>Step-free entrance.</p><a href="#contact-us">Contact</a><a href="/visit-us/accessibility#getting-here">Getting here</a><a href="/visit-us/accessibility/">Accessibility</a>',
      );
    });
    const result = await researchVenueFacts(
      testConfig(),
      { officialWebsiteUrl: 'https://wellcomecollection.org/visit-us/accessibility' },
      { fetchImpl: fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'] },
    );
    expect(fetched).toEqual(['https://wellcomecollection.org/visit-us/accessibility']);
    expect(result.pagesFetched).toHaveLength(1);
    expect(result.fetchStatus).toBe('ok');
  });
});

describe('blocked or unreachable venue websites', () => {
  const run = (fetchImpl: unknown, url = 'https://www.britishmuseum.org/visit/accessibility-museum') =>
    researchVenueFacts(
      testConfig(),
      { officialWebsiteUrl: url, venueName: 'British Museum' },
      { fetchImpl: fetchImpl as typeof fetch, resolveHostname: async () => ['203.0.113.10'], now: () => new Date('2026-12-14T10:00:00.000Z') },
    );

  it.each([401, 403, 429])('HTTP %i on the landing page is blocked_by_site, not a thrown 502', async (status) => {
    const result = await run(vi.fn(async () => new Response('denied', { status })));
    expect(result).toMatchObject({
      fetchStatus: 'blocked_by_site',
      claims: [],
      extractionMode: 'none',
      pagesFetched: [],
      contactEmail: null,
      retrievedAt: '2026-12-14T10:00:00.000Z',
      officialWebsiteUrl: 'https://www.britishmuseum.org/visit/accessibility-museum',
    });
    expect(result.warnings).toEqual([
      `This website blocks automated access checks (HTTP ${status}). Open the official website directly or ask venue staff in Step 5.`,
    ]);
  });

  it('a network failure or timeout is unreachable with a 200-style result', async () => {
    const result = await run(
      vi.fn(async () => {
        throw new Error('socket hang up');
      }),
    );
    expect(result.fetchStatus).toBe('unreachable');
    expect(result.claims).toEqual([]);
    expect(result.extractionMode).toBe('none');
    expect(result.warnings[0]).toMatch(/^Could not load this website automatically \(network error\)\./);
  });

  it('other upstream HTTP errors are unreachable', async () => {
    const result = await run(vi.fn(async () => new Response('x', { status: 503 })));
    expect(result.fetchStatus).toBe('unreachable');
    expect(result.warnings[0]).toMatch(/Could not load this website automatically/);
  });

  it('keeps genuine SSRF blocks and invalid URLs as 400s', async () => {
    await expect(run(vi.fn(), 'http://127.0.0.1/admin')).rejects.toMatchObject({ statusCode: 400 });
    await expect(run(vi.fn(), 'not a url')).rejects.toBeInstanceOf(ApiError);
    await expect(
      researchVenueFacts(
        testConfig(),
        { officialWebsiteUrl: 'https://internal.example/' },
        { fetchImpl: vi.fn() as unknown as typeof fetch, resolveHostname: async () => ['10.0.0.5'] },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('does not swallow a client-cancelled request', async () => {
    const controller = new AbortController();
    controller.abort(new Error('client closed request'));
    await expect(
      researchVenueFacts(
        testConfig(),
        { officialWebsiteUrl: 'https://museum.example/' },
        {
          fetchImpl: vi.fn(async () => {
            throw new Error('aborted');
          }) as unknown as typeof fetch,
          resolveHostname: async () => ['203.0.113.10'],
          signal: controller.signal,
        },
      ),
    ).rejects.toBeDefined();
  });

  it('classifies failures', () => {
    expect(classifyUpstreamFetchFailure(403).fetchStatus).toBe('blocked_by_site');
    expect(classifyUpstreamFetchFailure(500).fetchStatus).toBe('unreachable');
    expect(classifyUpstreamFetchFailure(undefined, 'timed out').warning).toContain('(timed out)');
    expect(classifyUpstreamFetchFailure().warning).toBe(
      'Could not load this website automatically. Open the official website directly or ask venue staff in Step 5.',
    );
  });
});
