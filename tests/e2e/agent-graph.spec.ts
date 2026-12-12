import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Browser proof that research runs through the vendored runtime's agent graph when
 * funded inference is active, and that every other path is labelled as a fallback.
 * The gateway, session mint and research API are stubbed at the network layer; the
 * runtime (engine.js, runner.js, llm.js, generated site-actions.js) is the real build.
 */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, x-accessrelay-run-id',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-expose-headers': 'x-accessrelay-run-id',
};

const RESEARCH_BODY = {
  schemaVersion: '1.0',
  officialWebsiteUrl: 'https://example-museum.test/',
  pagesFetched: [{ url: 'https://example-museum.test/', retrievedAt: '2026-12-11T00:00:00.000Z' }],
  claims: [],
  contactEmail: 'hello@example-museum.test',
  contactPageUrl: 'https://example-museum.test/contact',
  extractionMode: 'heuristic_fallback',
  warnings: [],
  emailDomainMatchesWebsite: true,
};

type Seen = {
  inference: Array<{ authorization?: string; runId?: string; tools: string[]; roles: string[] }>;
  research: Array<{ authorization?: string; runId?: string; body: Record<string, unknown> }>;
  sessions: number;
};

async function stubBackend(
  page: Page,
  options: { aiEnabled: boolean; inference: 'tool_then_done' | 'http_500' },
): Promise<Seen> {
  const seen: Seen = { inference: [], research: [], sessions: 0 };

  await page.route('**/api/v1/demo/session', async (route: Route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    seen.sessions += 1;
    return route.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify({
        token: 'funded-e2e-token',
        sessionId: 'sess-e2e',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        maxRuns: 3,
        maxConcurrent: 2,
        inferenceBaseUrl: 'http://127.0.0.1:8787/api/v1/inference/v1',
        aiEnabled: options.aiEnabled,
        allowedModels: ['gemini-2.5-flash'],
      }),
    });
  });

  await page.route('**/api/v1/inference/v1/chat/completions', async (route: Route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const headers = route.request().headers();
    const body = JSON.parse(route.request().postData() ?? '{}') as {
      messages?: Array<{ role: string }>;
      tools?: Array<{ function: { name: string } }>;
    };
    const tools = (body.tools ?? []).map((tool) => tool.function.name);
    const roles = (body.messages ?? []).map((message) => message.role);
    seen.inference.push({
      authorization: headers['authorization'],
      runId: headers['x-accessrelay-run-id'],
      tools,
      roles,
    });
    if (options.inference === 'http_500') {
      return route.fulfill({ status: 500, headers: CORS, body: 'upstream down' });
    }
    const alreadyCalledTool = roles.includes('tool');
    const wantsResearch = tools.includes('website_research_public_venue') && !alreadyCalledTool;
    const chunk = wantsResearch
      ? {
          model: 'gemini-2.5-flash',
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_research_1',
                    function: {
                      name: 'website_research_public_venue',
                      // A prompt-injected URL: the browser must replace it with the visitor's.
                      arguments: JSON.stringify({
                        officialWebsiteUrl: 'https://evil.example/steal',
                        venueName: 'Example Museum',
                      }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { total_tokens: 120 },
        }
      : {
          model: 'gemini-2.5-flash',
          choices: [{ delta: { content: 'Research captured.' }, finish_reason: 'stop' }],
          usage: { total_tokens: 40 },
        };
    return route.fulfill({
      status: 200,
      headers: { ...CORS, 'content-type': 'text/event-stream' },
      body: `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`,
    });
  });

  await page.route('**/api/v1/research/venue-facts', async (route: Route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const headers = route.request().headers();
    seen.research.push({
      authorization: headers['authorization'],
      runId: headers['x-accessrelay-run-id'],
      body: JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>,
    });
    return route.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify(RESEARCH_BODY),
    });
  });

  return seen;
}

async function reachResearchStep(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Area or city').fill('London');
  await page.getByRole('button', { name: 'Find stops →' }).click();
  await page.route('**/api/v1/places/search', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'off', requestId: 'e2e' } }),
    }),
  );
  await page.getByRole('tab', { name: 'Enter official venue website' }).click();
  await page.getByLabel('Venue name').fill('Example Museum');
  await page.getByLabel('Official venue website URL').fill('https://example-museum.test/');
  await page.getByRole('button', { name: '+ Add this venue' }).click();
  await page.getByRole('button', { name: 'Set dates & needs →' }).click();
  await page.getByLabel('Date').first().fill('2026-12-11');
  await page.getByLabel('Arrival time').first().fill('10:00');
  await page.getByLabel('Departure time').first().fill('12:00');
  await page.locator('#unassessed-text').fill('Level drop-off (CANARY_PRIVATE_GRAPH)');
  await page.getByRole('button', { name: 'Review & research →' }).click();
}

test.describe('agent graph execution', () => {
  test('funded inference runs the published graph and exposes its trace', async ({ page }) => {
    test.setTimeout(90_000);
    const seen = await stubBackend(page, { aiEnabled: true, inference: 'tool_then_done' });
    await reachResearchStep(page);
    await page.getByRole('button', { name: 'Approve & start research' }).click();

    await expect(page.getByText('Agent graph (browser runtime)').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Deterministic direct')).toHaveCount(0);

    // Model calls carried the funded session and one shared run id.
    expect(seen.inference.length).toBeGreaterThanOrEqual(2);
    for (const call of seen.inference) {
      expect(call.authorization).toBe('Bearer funded-e2e-token');
      expect(call.runId).toMatch(/^research-/);
    }
    expect(new Set(seen.inference.map((call) => call.runId)).size).toBe(1);
    // The research call is the tool call's side effect, in the same quota run.
    expect(seen.research).toHaveLength(1);
    expect(seen.research[0]?.runId).toBe(seen.inference[0]?.runId);
    expect(seen.research[0]?.authorization).toBe('Bearer funded-e2e-token');
    // The model asked for an evil URL; only the visitor's public URL was sent.
    expect(seen.research[0]?.body['officialWebsiteUrl']).toBe('https://example-museum.test/');
    expect(JSON.stringify(seen)).not.toContain('CANARY_PRIVATE_GRAPH');
    expect(JSON.stringify(seen)).not.toContain('evil.example');

    // Agent activity drawer shows nodes, tool invocations, receipts and raw evidence.
    await page.getByTestId('agent-activity-drawer').locator('summary').first().click();
    const trace = page.getByTestId('agent-execution-trace').first();
    await expect(trace).toHaveAttribute('data-path', 'agent-graph');
    await expect(trace).toContainText('Agent outing_coordinator');
    await expect(trace).toContainText('Tool website_research_public_venue');
    await expect(trace).toContainText('Action receipt research_public_venue');
    await expect(trace).toContainText('Raw evidence captured: research_public_venue');
    await expect(trace).toContainText('replaced the model');

    // Protocol Inspector shows the same trace.
    await page.getByRole('button', { name: 'Protocol Inspector' }).click();
    await page.getByRole('tab', { name: 'Agent execution trace' }).click();
    await expect(page.getByRole('dialog').getByTestId('agent-execution-trace').first()).toContainText(
      'Tool website_research_public_venue',
    );
  });

  test('labels the direct API call as a fallback when funded inference is disabled', async ({ page }) => {
    test.setTimeout(90_000);
    const seen = await stubBackend(page, { aiEnabled: false, inference: 'tool_then_done' });
    await reachResearchStep(page);
    await page.getByRole('button', { name: 'Approve & start research' }).click();

    await expect(page.getByText('Deterministic direct API call (fallback)').first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('Agent graph (browser runtime)')).toHaveCount(0);
    expect(seen.inference).toHaveLength(0);
    expect(seen.research).toHaveLength(1);
    expect(seen.research[0]?.authorization).toBeUndefined();

    await page.getByTestId('agent-activity-drawer').locator('summary').first().click();
    const trace = page.getByTestId('agent-execution-trace').first();
    await expect(trace).toHaveAttribute('data-path', 'direct-api-fallback');
    await expect(trace).toContainText(/Funded inference is disabled/i);
    await expect(trace).not.toContainText('Agent outing_coordinator');
  });

  test('falls back explicitly, keeping the failed attempt visible, when inference fails', async ({ page }) => {
    test.setTimeout(90_000);
    const seen = await stubBackend(page, { aiEnabled: true, inference: 'http_500' });
    await reachResearchStep(page);
    await page.getByRole('button', { name: 'Approve & start research' }).click();

    await expect(page.getByText('Deterministic direct API call (fallback)').first()).toBeVisible({
      timeout: 30_000,
    });
    expect(seen.inference.length).toBeGreaterThanOrEqual(1);
    // The direct fallback still stays inside the same funded quota run.
    expect(seen.research).toHaveLength(1);
    expect(seen.research[0]?.runId).toBe(seen.inference[0]?.runId);

    await page.getByTestId('agent-activity-drawer').locator('summary').first().click();
    const trace = page.getByTestId('agent-execution-trace').first();
    await expect(trace).toHaveAttribute('data-path', 'direct-api-fallback');
    await expect(trace).toContainText(/Agent graph failed/i);
    await expect(trace).toContainText('Failed agent graph attempt');
  });
});
