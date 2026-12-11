import { expect, test } from '@playwright/test';

function buildValidMuseumSnapshot(now: Date) {
  const observedAt = now.toISOString();
  const stableUntil = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const liftUntil = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
  const source = {
    url: 'https://museum.example/access',
    label: 'Museum demo access sheet',
    publisherRole: 'operator',
  };

  return {
    schemaVersion: '1.0',
    venueId: 'museum-demo',
    revision: 1,
    publishedAt: observedAt,
    dataMode: 'demo',
    timeZone: 'UTC',
    pathInventoryComplete: true,
    nodes: [
      { id: 'ent-main', kind: 'entrance' },
      { id: 'ent-side', kind: 'entrance' },
      { id: 'gal-1', kind: 'gallery' },
      { id: 'toi-1', kind: 'toilet' },
    ],
    facts: [
      {
        id: 'w-seg-main',
        subjectId: 'seg-main',
        property: 'clear_width_cm',
        value: 90,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 's-seg-main',
        subjectId: 'seg-main',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'w-seg-side',
        subjectId: 'seg-side',
        property: 'clear_width_cm',
        value: 100,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 's-seg-side',
        subjectId: 'seg-side',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'w-seg-toi',
        subjectId: 'seg-toi',
        property: 'clear_width_cm',
        value: 90,
        unit: 'cm',
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 's-seg-toi',
        subjectId: 'seg-toi',
        property: 'step_free',
        value: true,
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'f-lift-main',
        subjectId: 'ent-main',
        property: 'lift_state',
        value: 'operational',
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: liftUntil,
      },
      {
        id: 'f-toilet-present',
        subjectId: 'toi-1',
        property: 'toilet_present',
        value: true,
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
      {
        id: 'f-toilet-grab',
        subjectId: 'toi-1',
        property: 'toilet_grab_rails',
        value: true,
        state: 'known',
        basis: 'demo',
        source,
        observedAt,
        validUntil: stableUntil,
      },
    ],
    segments: [
      { id: 'seg-main', from: 'ent-main', to: 'gal-1', factIds: ['w-seg-main', 's-seg-main'] },
      { id: 'seg-side', from: 'ent-side', to: 'gal-1', factIds: ['w-seg-side', 's-seg-side'] },
      { id: 'seg-toi', from: 'gal-1', to: 'toi-1', factIds: ['w-seg-toi', 's-seg-toi'] },
    ],
    paths: [
      {
        id: 'p-main-gallery',
        from: 'ent-main',
        to: 'gal-1',
        segmentIds: ['seg-main'],
        factIds: ['f-lift-main'],
      },
      {
        id: 'p-side-gallery',
        from: 'ent-side',
        to: 'gal-1',
        segmentIds: ['seg-side'],
        factIds: [],
      },
      {
        id: 'p-gallery-toilet',
        from: 'gal-1',
        to: 'toi-1',
        segmentIds: ['seg-toi'],
        factIds: ['f-toilet-present', 'f-toilet-grab'],
      },
    ],
    visitOptions: [
      {
        id: 'opt-main-lift',
        label: 'Main entrance with lift',
        requiredPathIds: ['p-main-gallery', 'p-gallery-toilet'],
        opensAt: '09:00',
        closesAt: '17:00',
      },
      {
        id: 'opt-ground',
        label: 'Ground-floor side entrance',
        requiredPathIds: ['p-side-gallery', 'p-gallery-toilet'],
        opensAt: '09:00',
        closesAt: '17:00',
      },
    ],
  };
}

function buildMockBridgeHtml(snapshot: unknown): string {
  const json = JSON.stringify(snapshot).replace(/</g, '\\u003c');
  return `<!doctype html>
<html>
<body>
<script>
  const SNAPSHOT = ${json};
  window.addEventListener('message', (event) => {
    if (event.data && event.data.protocol === 'nsdeploy-actions-v1' && event.data.type === 'connect') {
      const port = event.ports && event.ports[0];
      if (!port) return;
      port.onmessage = ({ data }) => {
        if (data.type === 'catalog') {
          port.postMessage({ id: data.id, ok: true, value: [{ name: 'get_access_snapshot' }] });
        } else if (data.type === 'execute' && data.name === 'get_access_snapshot') {
          port.postMessage({ id: data.id, ok: true, value: SNAPSHOT });
        } else {
          port.postMessage({ id: data.id, ok: false, error: 'Unsupported action' });
        }
      };
    }
  });
  window.parent.postMessage({ protocol: 'nsdeploy-actions-v1', type: 'ready' }, '*');
</script>
</body>
</html>`;
}

async function readConfiguredOrigins(page: import('@playwright/test').Page) {
  const stop1Text = (await page.locator('.stop-readonly').textContent()) ?? '';
  const cafeOptionText =
    (await page.getByLabel('2 · Café branch').locator('option:checked').textContent()) ?? '';
  const museumMatch = /\(museum-demo\s*·\s*(https?:\/\/[^)\s]+)/.exec(stop1Text);
  const cafeMatch = /\(cafe-[a-z-]+\s*·\s*(https?:\/\/[^)\s]+)/.exec(cafeOptionText);
  if (!museumMatch?.[1] || !cafeMatch?.[1]) {
    throw new Error(`Could not extract origins: "${stop1Text}" / "${cafeOptionText}"`);
  }
  return { museumOrigin: museumMatch[1], cafeOrigin: cafeMatch[1] };
}

test.describe('AccessRelay Coordinator E2E', () => {
  test('renders landmarks, skip link, café selector, and inline visit-window validation', async ({
    page,
  }) => {
    await page.goto('/?demo=1');

    const skipLink = page.locator('a.skip-link[href="#main-content"]');
    await expect(skipLink).toBeAttached();
    await expect(page.locator('main#main-content')).toHaveCount(1);

    const cafeSelect = page.getByLabel('2 · Café branch');
    await expect(cafeSelect).toBeVisible();
    await cafeSelect.selectOption('cafe-market');
    await expect(page.locator('.itinerary')).toContainText('Market Café');

    const loadButton = page.getByRole('button', { name: /Plan outing/i });
    await expect(loadButton).toBeEnabled();

    await page.getByLabel('End time').fill('09:00');
    await expect(page.getByRole('alert')).toContainText('End time must be after start time.');
    await expect(loadButton).toBeDisabled();

    await page.getByLabel('End time').fill('12:00');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(loadButton).toBeEnabled();
  });

  test('consent modal focuses safe Deny default, closes on Escape, and makes zero peer contact', async ({
    page,
  }) => {
    await page.goto('/?demo=1');
    const { museumOrigin, cafeOrigin } = await readConfiguredOrigins(page);

    const peerRequests: string[] = [];
    await page.route(`${museumOrigin}/**`, (route) => {
      peerRequests.push(route.request().url());
      return route.abort();
    });
    await page.route(`${cafeOrigin}/**`, (route) => {
      peerRequests.push(route.request().url());
      return route.abort();
    });

    const loadButton = page.getByRole('button', { name: /Plan outing/i });
    await loadButton.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(museumOrigin);

    const denyButton = dialog.getByRole('button', { name: 'Deny this origin' });
    await expect(denyButton).toBeFocused();

    // Escape denies stop 1; second prompt opens for stop 2, Escape denies stop 2 as well.
    await page.keyboard.press('Escape');
    await expect(dialog).toContainText(cafeOrigin);
    await page.keyboard.press('Escape');

    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('No origins approved. Zero peer contact.')).toBeVisible();
    expect(peerRequests).toEqual([]);
    await expect(loadButton).toBeFocused();

    // Re-open consent modal and cancel the entire multi-stop run in one click (no Stop 2 prompt).
    await loadButton.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(museumOrigin);
    await dialog.getByRole('button', { name: 'Cancel entire run' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/cancelled|Cancellation requested/i)).toBeVisible();
    expect(peerRequests).toEqual([]);
  });

  test('loads cross-origin bridge snapshot, shows human-readable evidence, and re-evaluates locally', async ({
    page,
  }) => {
    await page.goto('/?demo=1');
    const { museumOrigin, cafeOrigin } = await readConfiguredOrigins(page);

    const snapshot = buildValidMuseumSnapshot(new Date());
    const bridgeHtml = buildMockBridgeHtml(snapshot);
    let museumRequests = 0;

    await page.route(`${museumOrigin}/**`, async (route) => {
      museumRequests += 1;
      const url = new URL(route.request().url());
      const corsHeaders = { 'Access-Control-Allow-Origin': '*' };

      if (url.pathname === '/agent-manifest.json') {
        return route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({
            brand: 'Museum',
            networks: [{ name: 'museum_access', hocon: './museum_access.network.json' }],
            actions: { bridge: '/bridge/action-bridge.html' },
          }),
        });
      }
      if (url.pathname === '/museum_access.network.json') {
        return route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({ name: 'museum_access' }),
        });
      }
      if (url.pathname === '/bridge/action-bridge.html') {
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: bridgeHtml,
        });
      }
      return route.abort();
    });

    const cafeSnapshot = { ...snapshot, venueId: 'cafe-riverside' };
    const cafeBridgeHtml = buildMockBridgeHtml(cafeSnapshot);
    await page.route(`${cafeOrigin}/**`, async (route) => {
      const url = new URL(route.request().url());
      const corsHeaders = { 'Access-Control-Allow-Origin': '*' };
      if (url.pathname === '/agent-manifest.json') {
        return route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({
            brand: 'Cafes',
            networks: [{ name: 'cafe_access', hocon: './cafe_access.network.json' }],
            actions: { bridge: '/bridge/action-bridge.html' },
          }),
        });
      }
      if (url.pathname === '/cafe_access.network.json') {
        return route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({ name: 'cafe_access' }),
        });
      }
      if (url.pathname === '/bridge/action-bridge.html') {
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: cafeBridgeHtml,
        });
      }
      return route.abort();
    });

    await page.getByRole('button', { name: /Plan outing/i }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(museumOrigin);
    await dialog.getByRole('button', { name: 'Approve contact' }).click();

    await expect(dialog).toContainText(cafeOrigin);
    await dialog.getByRole('button', { name: 'Approve contact' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.locator('.evidence-card')).toHaveCount(2);
    const evidenceCard = page.locator('.evidence-card').first();
    await expect(evidenceCard).toBeVisible();
    await expect(evidenceCard).toContainText('Supported by published facts');
    await expect(evidenceCard).toContainText('Meets stated requirements');
    await expect(evidenceCard).not.toContainText('WIDTH_BELOW_REQUIREMENT');

    // Enabling Additional needs locally adds a Drafted confirmation question card, and Copy question works.
    await page.getByLabel('Additional needs').fill('Quiet table near exit');
    await expect(evidenceCard).toContainText('Needs confirmation');
    const copyButton = evidenceCard.getByRole('button', { name: /Copy question/i }).first();
    await expect(copyButton).toBeVisible();
    await copyButton.click();
    await expect(evidenceCard.getByRole('button', { name: /Copied ✓/i }).first()).toBeVisible();

    const requestsAfterLoad = museumRequests;
    expect(requestsAfterLoad).toBe(3);

    // Clearing width input should show inline error without crashing React, then recover on 120.
    const widthInput = page.getByLabel('Minimum clear doorway width (cm)');
    await widthInput.fill('');
    await expect(page.getByRole('alert')).toContainText('Enter a positive clear doorway width in cm.');
    await widthInput.fill('120');
    await expect(page.getByRole('alert')).toHaveCount(0);

    await expect(evidenceCard).toContainText('Clear width is below your required minimum');
    await expect(evidenceCard).toContainText('Conflicts with a requirement');
    expect(museumRequests).toBe(requestsAfterLoad);

    // Switching café branch clears the stale Riverside Café card and shows the Market Café placeholder.
    await page.getByLabel('2 · Café branch').selectOption('cafe-market');
    await expect(page.locator('.evidence-card')).toHaveCount(1);
    await expect(page.locator('.itinerary')).not.toContainText('cafe-riverside');
    await expect(page.locator('.itinerary')).toContainText('Market Café');
    await expect(page.locator('.itinerary')).toContainText('Not loaded yet');

    await page.locator('.activity-drawer summary').click();
    const traceText = (await page.locator('#trace-log').textContent()) ?? '';
    expect(traceText).toContain('typed_evidence_captured');
    expect(traceText).not.toContain('Authorization');

    // Protocol Inspector → local simulator + live bridge iframe evaluate_public_case.
    await page.getByRole('button', { name: /Protocol Inspector/i }).click();
    const inspector = page.getByRole('dialog', { name: /Protocol Inspector/i });
    await expect(inspector).toBeVisible();
    await inspector.getByRole('tab', { name: /Simulate evaluate_public_case/i }).click();
    await inspector.getByRole('button', { name: /Run local simulator/i }).click();
    const result = inspector.locator('[data-testid="evaluate-public-case-result"]');
    await expect(result).toBeVisible();
    const assessmentJson = (await result.textContent()) ?? '';
    expect(assessmentJson).toContain('"assessments"');
    expect(assessmentJson).toMatch(/"status"\s*:\s*"(meets|conflicts|unknown)"/);
    expect(assessmentJson).not.toContain('Quiet table near exit');
    expect(assessmentJson).not.toContain('PrivatePlannerState');

    // Live bridge iframe proof (must not rely on parent-page __accessrelayEvaluatePublicCase).
    await inspector.getByRole('button', { name: /Run via live bridge iframe/i }).click();
    const bridgeResult = inspector.locator('[data-testid="evaluate-public-case-bridge-result"]');
    await expect(bridgeResult).toBeVisible({ timeout: 20_000 });
    const bridgeJson = (await bridgeResult.textContent()) ?? '';
    expect(bridgeJson).toContain('live-bridge-iframe');
    expect(bridgeJson).toContain('"assessments"');
    expect(bridgeJson).toMatch(/"status"\s*:\s*"(meets|conflicts|unknown)"/);
    await expect(inspector.locator('[data-testid="evaluate-bridge-error"]')).toHaveCount(0);
  });
});
