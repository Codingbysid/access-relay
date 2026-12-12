import { describe, expect, it, vi } from 'vitest';
import { researchVenueFacts } from '../services/venue-research.js';
import type { AppConfig } from '../config.js';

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

describe('researchVenueFacts', () => {
  it('rejects private requirement canaries', async () => {
    await expect(
      researchVenueFacts(testConfig(), {
        officialWebsiteUrl: 'https://museum.example/access',
        venueName: 'requirement profile wheelchair width 85',
      }),
    ).rejects.toThrow(/Private requirement/i);
  });

  it('extracts grounded heuristic claims and contact email without inventing observedAt', async () => {
    const html = `
      <html><body>
        <p>Step-free entrance via the ramp on Main Street.</p>
        <p>Accessible toilet with grab rails on the ground floor.</p>
        <p>Email access@museum.example for questions.</p>
        <a href="/contact">Contact</a>
      </body></html>
    `;
    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/contact')) {
        return new Response('<p>Contact access@museum.example</p>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    });

    const result = await researchVenueFacts(
      testConfig({ aiEnabled: false }),
      {
        officialWebsiteUrl: 'https://museum.example/',
        venueName: 'City Museum',
      },
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        resolveHostname: async () => ['203.0.113.10'],
      },
    );

    expect(result.extractionMode).toBe('ai_disabled');
    expect(result.claims.some((c) => c.property === 'step_free_entrance' && c.state === 'known')).toBe(
      true,
    );
    expect(result.claims.every((c) => c.observedOrPublishedAt === null)).toBe(true);
    expect(result.contactEmail).toBe('access@museum.example');
    expect(result.claims.some((claim) => claim.property === 'clear_width_cm')).toBe(false);
  });

  it('does not invent clear_width_cm or observedOrPublishedAt when Gemini is off', async () => {
    const html = `
      <html><body>
        <p>The entrance door width is 90 cm and the corridor is wide.</p>
        <p>Published on 1 January 2020.</p>
      </body></html>
    `;
    const result = await researchVenueFacts(
      testConfig({ aiEnabled: false }),
      { officialWebsiteUrl: 'https://museum.example/access', venueName: 'City Museum' },
      {
        fetchImpl: async () =>
          new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } }),
        resolveHostname: async () => ['203.0.113.10'],
      },
    );
    expect(result.extractionMode).toBe('ai_disabled');
    expect(result.claims.some((claim) => claim.property === 'clear_width_cm')).toBe(false);
    expect(result.claims.every((claim) => claim.observedOrPublishedAt === null)).toBe(true);
  });

  it('extracts IME-style accessibility page claims without inventing doorway centimetres', async () => {
    const accessibilityHtml = `
      <html><body>
        <h1>Accessibility</h1>
        <p>All floors are accessible via lift and all galleries are wheelchair accessible.
        Wheelchairs free of any charges are available on request.</p>
        <p>All restrooms are suited for children with additional needs.</p>
        <p>There is designated parking for parents of children with additional needs.</p>
        <p>For queries write to us at specialprojects@indianmusicexpereice.org</p>
      </body></html>
    `;
    const homeHtml = `
      <html><body>
        <nav>${'Home chrome '.repeat(400)}</nav>
        <a href="/accessibility/">Accessibility</a>
        <a href="/visit/">Visit</a>
        <p>Welcome to the museum gift shop and cafe hours.</p>
      </body></html>
    `;
    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/accessibility')) {
        return new Response(accessibilityHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response(homeHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    });

    const result = await researchVenueFacts(
      testConfig({ aiEnabled: false }),
      { officialWebsiteUrl: 'https://indianmusicexperience.org/', venueName: 'IME' },
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        resolveHostname: async () => ['203.0.113.10'],
      },
    );

    expect(result.pagesFetched.some((p) => p.url.includes('/accessibility'))).toBe(true);
    expect(result.claims.some((c) => c.property === 'lift_state' && c.state === 'known')).toBe(true);
    expect(result.claims.some((c) => c.property === 'step_free_entrance' && c.state === 'known')).toBe(
      true,
    );
    expect(result.claims.some((c) => c.property === 'accessible_toilet' && c.state === 'known')).toBe(
      true,
    );
    expect(result.claims.some((c) => c.property === 'accessible_parking' && c.state === 'known')).toBe(
      true,
    );
    expect(result.claims.some((c) => c.property === 'clear_width_cm')).toBe(false);
    const lift = result.claims.find((c) => c.property === 'lift_state' && c.state === 'known');
    expect(lift?.supportingQuote.toLowerCase()).toMatch(/lift/);
    expect(lift?.sourceUrl).toContain('/accessibility');
    expect(result.emailDomainMatchesWebsite).toBe(false);
    expect(result.contactEmail).toBe('specialprojects@indianmusicexpereice.org');
  });

  it('warns when a Gemini quote cannot be verified on the page', async () => {
    const html = `<html><body><p>All floors are accessible via lift.</p></body></html>`;
    const fetchImpl = vi.fn(async () => {
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } });
    });
    const geminiFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/chat/completions')) {
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  claims: [
                    {
                      property: 'lift_state',
                      value: true,
                      state: 'known',
                      supportingQuote: 'This sentence is not on the page at all.',
                      observedOrPublishedAt: null,
                    },
                    {
                      property: 'lift_state',
                      value: true,
                      state: 'known',
                      supportingQuote: 'All floors are accessible via lift.',
                      observedOrPublishedAt: null,
                    },
                  ],
                }),
              },
            },
          ],
        });
      }
      return fetchImpl();
    });

    const result = await researchVenueFacts(
      testConfig({
        aiEnabled: true,
        llmRouterApiKey: 'test-key',
        llmRouterBaseUrl: 'https://llm.example/v1',
      }),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
      {
        fetchImpl: geminiFetch as unknown as typeof fetch,
        resolveHostname: async () => ['203.0.113.10'],
      },
    );

    expect(result.extractionMode).toBe('gemini_grounded');
    expect(result.warnings.some((w) => /supportingQuote was not found/i.test(w))).toBe(true);
    expect(result.claims.some((c) => c.property === 'lift_state' && c.state === 'known')).toBe(true);
    expect(result.claims.every((c) => c.observedOrPublishedAt === null)).toBe(true);
  });
});
