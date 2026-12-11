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
});
