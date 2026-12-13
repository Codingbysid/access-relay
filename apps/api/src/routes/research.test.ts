import { describe, expect, it, vi } from 'vitest';
import {
  heuristicClaims,
  researchVenueFacts,
  type InferenceGate,
} from '../services/venue-research.js';
import { ApiError } from '../errors.js';
import type { AppConfig } from '../config.js';
import type { Db } from '../db.js';
import { buildServer } from '../server.js';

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

  /** The four exact live-audit sentences from https://indianmusicexperience.org/accessibility/. */
  const IME_SENTENCES = {
    galleries: 'All floors are accessible via lift and all galleries are wheelchair accessible.',
    restrooms: 'All restrooms are suited for children with additional needs.',
    parking:
      'There is designated parking for parents of children with additional needs. Please get in touch with our staff at the Box Office for assistance.',
    gallery: 'all galleries are wheelchair accessible',
  };
  const IME_PAGE = `
      <html><body>
        <h1>Accessibility</h1>
        <p>${IME_SENTENCES.galleries}
        Wheelchairs free of any charges are available on request.</p>
        <p>${IME_SENTENCES.restrooms}</p>
        <p>${IME_SENTENCES.parking}</p>
        <p>For queries write to us at specialprojects@indianmusicexpereice.org</p>
      </body></html>
    `;

  function imeFetch() {
    const homeHtml = `
      <html><body>
        <nav>${'Home chrome '.repeat(400)}</nav>
        <a href="/accessibility/">Accessibility</a>
        <a href="/visit/">Visit</a>
        <p>Welcome to the museum gift shop and cafe hours.</p>
      </body></html>
    `;
    return vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/chat/completions')) {
        return Response.json({ choices: [{ message: { content: JSON.stringify({ claims: [] }) } }] });
      }
      return new Response(url.includes('/accessibility') ? IME_PAGE : homeHtml, {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    });
  }

  it('does not turn the four IME sentences into false meets-style claims (keyword path)', async () => {
    const fetchImpl = imeFetch();
    const result = await researchVenueFacts(
      testConfig({ aiEnabled: false }),
      { officialWebsiteUrl: 'https://indianmusicexperience.org/', venueName: 'IME' },
      { fetchImpl: fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'] },
    );

    expect(result.pagesFetched.some((p) => p.url.includes('/accessibility'))).toBe(true);
    const known = result.claims.filter((c) => c.state === 'known');
    for (const property of [
      'step_free_entrance',
      'lift_state',
      'accessible_toilet',
      'accessible_parking',
      'clear_width_cm',
    ]) {
      expect(known.some((c) => c.property === property)).toBe(false);
    }
    // A lift's existence is kept as an informational fact only.
    const presence = known.find((c) => c.property === 'lift_present');
    expect(presence?.supportingQuote.toLowerCase()).toContain('lift');
    expect(presence?.extractionMethod).toBe('heuristic_fallback');
    expect(result.extractionMode).toBe('ai_disabled');
    expect(result.emailDomainMatchesWebsite).toBe(false);
    expect(result.contactEmail).toBe('specialprojects@indianmusicexpereice.org');
  });

  it.each([
    ['galleries are not the entrance', IME_SENTENCES.galleries, ['step_free_entrance', 'lift_state']],
    ['children with additional needs are not wheelchair toilets', IME_SENTENCES.restrooms, ['accessible_toilet']],
    ['parents of children are not accessible parking', IME_SENTENCES.parking, ['accessible_parking']],
    ['a bare gallery clause is not the entrance', IME_SENTENCES.gallery, ['step_free_entrance']],
  ])('heuristic rejects overstated claim: %s', (_label, sentence, forbidden) => {
    const claims = heuristicClaims(`${sentence}\n`, 'https://example.org/accessibility');
    for (const property of forbidden) {
      expect(claims.some((c) => c.property === property && c.state === 'known')).toBe(false);
    }
  });

  it('keeps explicit wording as known claims and ignores negated or ambiguous sentences', () => {
    const page = [
      'The main entrance is step-free with a level threshold.',
      'We have an accessible toilet on the ground floor.',
      'Wheelchair accessible parking bays are next to the door.',
      'The side entrance is not wheelchair accessible.',
      'Grab rails are not fitted in every cubicle.',
    ].join('\n');
    const claims = heuristicClaims(page, 'https://example.org/access').filter((c) => c.state === 'known');
    expect(claims.map((c) => c.property).sort()).toEqual([
      'accessible_parking',
      'accessible_toilet',
      'step_free_entrance',
    ]);
    expect(claims.every((c) => c.extractionMethod === 'heuristic_fallback')).toBe(true);
    // The negated sentences never become `true`.
    expect(claims.find((c) => c.property === 'step_free_entrance')?.supportingQuote).toMatch(/main entrance/);
  });

  function gateStub(overrides: Partial<InferenceGate> = {}) {
    const settled: number[] = [];
    const gate: InferenceGate = {
      maxOutputTokens: 256,
      maxTokensPerRun: 4000,
      reserve: vi.fn(async () => ({ id: 'reservation' })),
      settle: vi.fn(async (_reservation, tokens) => {
        settled.push(tokens);
      }),
      ...overrides,
    };
    return { gate, settled };
  }

  const aiConfig = () =>
    testConfig({
      aiEnabled: true,
      llmRouterApiKey: 'test-key',
      llmRouterBaseUrl: 'https://llm.example/v1',
    });

  it('labels the result as keyword fallback when Gemini returns zero verified claims', async () => {
    const fetchImpl = imeFetch(); // Gemini answers {"claims": []}
    const { gate, settled } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://indianmusicexperience.org/', venueName: 'IME' },
      { fetchImpl: fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );

    expect(result.extractionMode).toBe('heuristic_fallback');
    expect(result.extractionSummary.geminiClaims).toBe(0);
    expect(result.extractionSummary.heuristicClaims).toBeGreaterThan(0);
    expect(result.claims.every((c) => c.extractionMethod === 'heuristic_fallback')).toBe(true);
    expect(result.warnings.some((w) => /no verified claims/i.test(w))).toBe(true);
    expect(result.claims.some((c) => c.state === 'known' && c.property === 'accessible_parking')).toBe(false);
    expect(gate.reserve).toHaveBeenCalled();
    expect(settled.length).toBe(gate.reserve ? (gate.reserve as ReturnType<typeof vi.fn>).mock.calls.length : 0);
  });

  it('drops Gemini over-claims for the four IME sentences instead of marking them true', async () => {
    const geminiFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/chat/completions')) {
        return Response.json({
          usage: { total_tokens: 321 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  claims: [
                    { property: 'step_free_entrance', value: true, state: 'known', supportingQuote: IME_SENTENCES.gallery },
                    { property: 'lift_state', value: true, state: 'known', supportingQuote: 'All floors are accessible via lift and all galleries are wheelchair accessible' },
                    { property: 'accessible_toilet', value: true, state: 'known', supportingQuote: 'All restrooms are suited for children with additional needs' },
                    { property: 'accessible_parking', value: true, state: 'known', supportingQuote: 'designated parking for parents of children with additional needs' },
                  ],
                }),
              },
            },
          ],
        });
      }
      return new Response(IME_PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } });
    });
    const { gate, settled } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://indianmusicexperience.org/accessibility/', venueName: 'IME' },
      { fetchImpl: geminiFetch as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );

    const known = result.claims.filter((c) => c.state === 'known');
    expect(known.some((c) => ['step_free_entrance', 'accessible_toilet', 'accessible_parking', 'lift_state'].includes(c.property))).toBe(false);
    // The lift sentence is only kept as a presence fact, by Gemini (a verified quote).
    const presence = known.find((c) => c.property === 'lift_present');
    expect(presence?.extractionMethod).toBe('gemini_grounded');
    expect(result.warnings.some((w) => /Reclassified lift claim/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /Dropped step_free_entrance/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /Dropped accessible_parking/i.test(w))).toBe(true);
    expect(result.extractionMode).toBe('gemini_grounded');
    expect(settled).toEqual([321]);
  });

  it('warns when a Gemini quote cannot be verified on the page', async () => {
    const html = `<html><body><p>The main entrance is step-free and level.</p></body></html>`;
    const geminiFetch = vi.fn(async (input: string | URL) => {
      if (String(input).includes('/chat/completions')) {
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  claims: [
                    { property: 'step_free_entrance', value: true, state: 'known', supportingQuote: 'This sentence is not on the page at all.', observedOrPublishedAt: null },
                    { property: 'step_free_entrance', value: true, state: 'known', supportingQuote: 'The main entrance is step-free and level.', observedOrPublishedAt: null },
                  ],
                }),
              },
            },
          ],
        });
      }
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } });
    });
    const { gate } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
      { fetchImpl: geminiFetch as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );

    expect(result.extractionMode).toBe('gemini_grounded');
    expect(result.warnings.some((w) => /supportingQuote was not found/i.test(w))).toBe(true);
    expect(result.claims.some((c) => c.property === 'step_free_entrance' && c.state === 'known')).toBe(true);
    expect(result.claims.every((c) => c.observedOrPublishedAt === null)).toBe(true);
  });

  it('settles at zero tokens and falls back honestly when the model call fails upstream', async () => {
    const geminiFetch = vi.fn(async (input: string | URL) => {
      if (String(input).includes('/chat/completions')) return new Response('boom', { status: 500 });
      return new Response('<p>The main entrance is step-free.</p>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    });
    const { gate, settled } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
      { fetchImpl: geminiFetch as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );
    expect(settled).toEqual([0]);
    expect(result.extractionMode).toBe('heuristic_fallback');
    expect(result.warnings.some((w) => /AI extraction unavailable/i.test(w))).toBe(true);
  });

  it('never calls the model when the quota gate refuses (fail closed)', async () => {
    const geminiFetch = vi.fn(async (input: string | URL) => {
      if (String(input).includes('/chat/completions')) throw new Error('model must not be called');
      return new Response('<p>The main entrance is step-free.</p>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    });
    const { gate } = gateStub({
      reserve: vi.fn(async () => {
        throw new ApiError('DEPENDENCY_UNAVAILABLE', 'Quota store unavailable; funded inference refused.', 503);
      }),
    });
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
      { fetchImpl: geminiFetch as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );
    expect(
      geminiFetch.mock.calls.filter(([input]) => String(input).includes('/chat/completions')),
    ).toHaveLength(0);
    expect(result.extractionMode).toBe('heuristic_fallback');
    expect(result.warnings.some((w) => /Quota store unavailable/i.test(w))).toBe(true);
  });

  it('does not spend on Gemini without a funded inference gate', async () => {
    const geminiFetch = vi.fn(async (input: string | URL) => {
      if (String(input).includes('/chat/completions')) throw new Error('model must not be called');
      return new Response('<p>The main entrance is step-free.</p>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    });
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
      { fetchImpl: geminiFetch as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'] },
    );
    expect(result.extractionMode).toBe('heuristic_fallback');
    expect(result.warnings.some((w) => /No funded inference session/i.test(w))).toBe(true);
  });
});

describe('POST /api/v1/research/venue-facts HTTP socket lifecycle', () => {
  it('does not abort in-flight venue fetches after POST body parsing finishes on a real socket', async () => {
    let signalWasAborted = false;
    const fetchImpl = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (init?.signal?.aborted) {
        signalWasAborted = true;
        throw new Error('The operation was aborted');
      }
      return new Response('<p>The main entrance is step-free.</p>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    });

    const app = await buildServer({
      config: testConfig(),
      db: {} as Db,
      skipManifestValidation: true,
      researchDeps: {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        resolveHostname: async () => ['203.0.113.10'],
      },
    });
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const response = await fetch(`${address}/api/v1/research/venue-facts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          venueName: 'City Museum',
          officialWebsiteUrl: 'https://museum.example/accessibility',
        }),
      });
      expect(response.status).toBe(200);
      expect(signalWasAborted).toBe(false);
      const body = (await response.json()) as { claims: Array<{ property: string; state: string }> };
      expect(body.claims.some((c) => c.property === 'step_free_entrance' && c.state === 'known')).toBe(true);
    } finally {
      await app.close();
    }
  });
});
