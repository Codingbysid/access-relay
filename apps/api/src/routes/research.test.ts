import { describe, expect, it, vi } from 'vitest';
import {
  buildSentenceIndex,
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


  type Pick = {
    property: string;
    value?: unknown;
    /** Text of the sentence to cite; resolved to its [S#] id from the prompt the model receives. */
    cite?: string;
    sentenceId?: string;
    extra?: Record<string, unknown>;
  };

  /** A fake model: reads the numbered sentences in the prompt and cites them by id, like Gemini. */
  function chatStub(
    pages: (url: string) => string,
    picks: Pick[],
    usage: { total_tokens: number } | undefined = { total_tokens: 321 },
  ) {
    const prompts: string[] = [];
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/chat/completions')) {
        const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
        const prompt = body.messages[1]?.content ?? '';
        prompts.push(prompt);
        const lines = prompt.split('\n');
        const claims = picks.map((pick) => {
          let sentenceId = pick.sentenceId;
          if (!sentenceId && pick.cite) {
            const line = lines.find((l) => l.includes(pick.cite as string));
            sentenceId = line ? /^\[(S\d+)\]/.exec(line)?.[1] : undefined;
          }
          return {
            property: pick.property,
            value: pick.value ?? true,
            state: 'known',
            sentenceId,
            observedOrPublishedAt: null,
            ...pick.extra,
          };
        });
        return Response.json({
          ...(usage ? { usage } : {}),
          choices: [{ message: { content: JSON.stringify({ claims }) } }],
        });
      }
      return new Response(pages(url), { status: 200, headers: { 'Content-Type': 'text/html' } });
    });
    const modelCalls = () =>
      fetchImpl.mock.calls.filter(([input]) => String(input).includes('/chat/completions')).length;
    return { fetchImpl, prompts, modelCalls };
  }

  const imePages = (url: string) =>
    url.includes('/accessibility')
      ? IME_PAGE
      : `<html><body><a href="/accessibility/">Accessibility</a><a href="/visit/">Visit</a><p>Welcome.</p></body></html>`;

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

  it('drops Gemini over-claims for the four IME sentences and keeps lift_present as gemini_grounded', async () => {
    const stub = chatStub(imePages, [
      { property: 'step_free_entrance', cite: 'all galleries are wheelchair accessible' },
      { property: 'lift_state', cite: 'All floors are accessible via lift' },
      { property: 'accessible_toilet', cite: 'All restrooms are suited for children with additional needs' },
      { property: 'accessible_parking', cite: 'designated parking for parents of children with additional needs' },
      { property: 'clear_width_cm', value: 85, cite: 'All floors are accessible via lift' },
    ]);
    const { gate, settled } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://indianmusicexperience.org/', venueName: 'IME' },
      { fetchImpl: stub.fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );

    const known = result.claims.filter((c) => c.state === 'known');
    expect(
      known.some((c) =>
        ['step_free_entrance', 'accessible_toilet', 'accessible_parking', 'lift_state', 'clear_width_cm'].includes(c.property),
      ),
    ).toBe(false);
    const presence = known.find((c) => c.property === 'lift_present');
    expect(presence?.extractionMethod).toBe('gemini_grounded');
    expect(presence?.supportingQuote).toContain('accessible via lift');
    expect(presence?.sourceUrl).toBe('https://indianmusicexperience.org/accessibility/');
    expect(known).toHaveLength(1);
    expect(result.warnings.some((w) => /Reclassified lift claim/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /Dropped step_free_entrance/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /Dropped accessible_parking/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /Dropped clear_width_cm/i.test(w))).toBe(true);
    expect(result.extractionMode).toBe('gemini_grounded');
    expect(result.extractionSummary.heuristicClaims).toBe(0);
    expect(settled).toEqual([321]);
  });

  it('makes exactly ONE model call per venue however many subpages were fetched', async () => {
    const stub = chatStub(imePages, [{ property: 'lift_present', cite: 'accessible via lift' }]);
    const { gate } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://indianmusicexperience.org/', venueName: 'IME' },
      { fetchImpl: stub.fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );
    expect(result.pagesFetched.length).toBeGreaterThan(1);
    expect(stub.modelCalls()).toBe(1);
    expect(gate.reserve).toHaveBeenCalledTimes(1);
    expect(gate.settle).toHaveBeenCalledTimes(1);
  });

  it('fetches only the landing page plus the best two subpages', async () => {
    const landing = `<html><body>
      <a href="/accessibility/">Accessibility</a><a href="/visit/">Visit</a>
      <a href="/faq/">FAQ</a><a href="/contact/">Contact</a><a href="/facilities/">Facilities</a>
      <p>Welcome.</p></body></html>`;
    const stub = chatStub((url) => (/\/(accessibility|visit|faq|contact|facilities)/.test(url) ? '<p>Hello.</p>' : landing), []);
    const result = await researchVenueFacts(
      testConfig({ aiEnabled: false }),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'M' },
      { fetchImpl: stub.fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'] },
    );
    expect(result.pagesFetched.map((p) => p.url)).toEqual([
      'https://museum.example/',
      'https://museum.example/accessibility/',
      'https://museum.example/visit/',
    ]);
  });

  it('drops a claim whose sentenceId does not exist and resolves quotes from the stored sentence', async () => {
    const html = `<html><body><p>The main entrance is step-free and level.</p></body></html>`;
    const stub = chatStub(() => html, [
      { property: 'step_free_entrance', sentenceId: 'S99' },
      { property: 'step_free_entrance', cite: 'The main entrance is step-free and level.' },
    ]);
    const { gate } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
      { fetchImpl: stub.fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );

    expect(result.extractionMode).toBe('gemini_grounded');
    expect(result.warnings.some((w) => /sentence that does not exist/i.test(w))).toBe(true);
    const known = result.claims.filter((c) => c.property === 'step_free_entrance' && c.state === 'known');
    expect(known).toHaveLength(1);
    expect(known[0]?.supportingQuote).toBe('The main entrance is step-free and level.');
    expect(known[0]?.extractionMethod).toBe('gemini_grounded');
    expect(result.claims.every((c) => c.observedOrPublishedAt === null)).toBe(true);
  });

  it('ignores any supportingQuote the model supplies and never trusts model-typed text', async () => {
    const html = `<html><body><p>The main entrance is step-free and level.</p></body></html>`;
    const stub = chatStub(() => html, [
      {
        property: 'step_free_entrance',
        cite: 'The main entrance is step-free and level.',
        extra: { supportingQuote: 'Invented quote that is not on the page', sourceUrl: 'https://evil.example/' },
      },
    ]);
    const { gate } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
      { fetchImpl: stub.fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );
    const claim = result.claims.find((c) => c.property === 'step_free_entrance');
    expect(claim?.supportingQuote).toBe('The main entrance is step-free and level.');
    expect(claim?.sourceUrl).toBe('https://museum.example/');
  });

  it('keeps a measured clear width only when the figure appears in the cited sentence', async () => {
    const html = `<html><body><p>The accessible entrance door has a clear opening of 92 cm.</p></body></html>`;
    const stub = chatStub(() => html, [
      { property: 'clear_width_cm', value: 92, cite: 'clear opening of 92 cm' },
      { property: 'clear_width_cm', value: 85, cite: 'clear opening of 92 cm' },
    ]);
    const { gate } = gateStub();
    const result = await researchVenueFacts(
      aiConfig(),
      { officialWebsiteUrl: 'https://museum.example/', venueName: 'City Museum' },
      { fetchImpl: stub.fetchImpl as unknown as typeof fetch, resolveHostname: async () => ['203.0.113.10'], inference: gate },
    );
    const widths = result.claims.filter((c) => c.property === 'clear_width_cm' && c.state === 'known');
    expect(widths.map((c) => c.value)).toEqual([92]);
  });

  it('spends the prompt budget on accessibility pages before the landing page', () => {
    const filler = Array.from({ length: 30 }, (_, i) => `Visitors can use the lift on level ${i + 1}.`).join('\n');
    const { index, prompt } = buildSentenceIndex(
      [
        { url: 'https://museum.example/', text: filler },
        { url: 'https://museum.example/accessibility/', text: 'The main entrance is step-free.' },
      ],
      200,
      (url) => url === 'https://museum.example/',
    );
    expect(index.entries[0]?.sourceUrl).toBe('https://museum.example/accessibility/');
    expect(index.byId.get('S1')?.text).toBe('The main entrance is step-free.');
    expect(prompt.length).toBeLessThan(260);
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

describe('POST /api/v1/research/venue-facts blocked websites', () => {
  async function post(fetchImpl: typeof fetch, officialWebsiteUrl: string) {
    const app = await buildServer({
      config: testConfig(),
      db: {} as Db,
      skipManifestValidation: true,
      researchDeps: { fetchImpl, resolveHostname: async () => ['203.0.113.10'] },
    });
    try {
      return await app.inject({
        method: 'POST',
        url: '/api/v1/research/venue-facts',
        payload: { venueName: 'British Museum', officialWebsiteUrl },
      });
    } finally {
      await app.close();
    }
  }

  it('answers 200 with a structured blocked_by_site result when the venue site returns 403', async () => {
    const res = await post(
      vi.fn(async () => new Response('Forbidden', { status: 403 })) as unknown as typeof fetch,
      'https://www.britishmuseum.org/visit/accessibility-museum',
    );
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      schemaVersion: '1.0',
      fetchStatus: 'blocked_by_site',
      claims: [],
      extractionMode: 'none',
      pagesFetched: [],
    });
    expect(String((body.warnings as string[])[0])).toMatch(/blocks automated access checks \(HTTP 403\)/);
    expect(typeof body.retrievedAt).toBe('string');
  });

  it('keeps SSRF blocks as 400', async () => {
    const res = await post(vi.fn() as unknown as typeof fetch, 'http://169.254.169.254/latest/meta-data');
    expect(res.statusCode).toBe(400);
  });
});

