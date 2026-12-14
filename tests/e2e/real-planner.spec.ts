import { expect, test, type Page } from '@playwright/test';

const RESEARCH_BODY = {
  schemaVersion: '1.0',
  officialWebsiteUrl: 'https://example-museum.test/',
  pagesFetched: [
    { url: 'https://example-museum.test/', retrievedAt: '2026-12-11T00:00:00.000Z' },
  ],
    claims: [],
    contactEmail: 'hello@example-museum.test',
    contactPageUrl: 'https://example-museum.test/contact',
    extractionMode: 'ai_disabled',
    warnings: [],
    emailDomainMatchesWebsite: true,
  };

test.describe('real-venue planner', () => {
  test('starts empty and keeps website entry working when Places is unavailable', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Where would you like to go?' })).toBeVisible();
    await expect(page.getByText('museum-demo')).toHaveCount(0);
    await expect(page.getByText('cafe-riverside')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Try multi-origin agentic venue demo' })).toHaveAttribute(
      'href',
      '?demo=1',
    );

    await page.getByLabel('Area or city').fill('London');
    await page.getByRole('button', { name: 'Find stops →' }).click();

    await page.route('**/api/v1/places/search', async (route) => {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'PROVIDER_NOT_CONFIGURED',
            message: 'Google Places is not configured.',
            requestId: 'e2e',
          },
        }),
      });
    });

    await page.getByLabel('Search for a venue').fill('British Museum');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText(/official website directly/i)).toBeVisible();

    await page.getByRole('tab', { name: 'Enter official venue website' }).click();
    await page.getByLabel('Venue name').fill('Example Museum');
    await page.getByLabel('Official venue website URL').fill('https://example-museum.test/');
    await page.getByRole('button', { name: '+ Add this venue' }).click();

    await page.getByLabel('Venue name').fill('Riverside Hall');
    await page.getByLabel('Official venue website URL').fill('https://riverside-hall.test/');
    await page.getByRole('button', { name: '+ Add this venue' }).click();

    const list = page.locator('.added-stops');
    await expect(list).toContainText('Example Museum');
    await expect(list).toContainText('Riverside Hall');
    await page.getByRole('button', { name: 'Move Riverside Hall up' }).click();
    const names = await page.locator('.added-stop-name').allTextContents();
    expect(names[0]).toContain('Riverside');
    await page.getByRole('button', { name: 'Remove Example Museum from itinerary' }).click();
    await expect(page.getByText('Example Museum')).toHaveCount(0);

    await page.getByRole('button', { name: 'Set dates & needs →' }).click();
    await expect(page.getByLabel('Date').first()).toHaveAttribute('type', 'date');
    await expect(page.getByText('Toilet grab rails')).toBeVisible();
    await page.getByLabel('Date').first().fill('2026-12-11');
    await page.getByLabel('Departure time').first().fill('09:00');
    await page.getByLabel('Arrival time').first().fill('10:00');
    await expect(page.getByText('End time must be after start time.')).toBeVisible();
    await page.getByLabel('Arrival time').first().fill('10:00');
    await page.getByLabel('Departure time').first().fill('12:00');

    await page
      .getByRole('group', { name: 'Level for Clear doorway width' })
      .getByText('Required', { exact: true })
      .click();
    await page.getByLabel('Minimum clear width in cm').fill('85');
    await page.locator('#unassessed-text').fill('Need level drop-off near entrance (CANARY_PRIVATE_85CM)');
    await page.getByRole('button', { name: 'Review & research →' }).click();

    let researchCalls = 0;
    await page.route('**/api/v1/research/venue-facts', async (route) => {
      researchCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(RESEARCH_BODY),
      });
    });
    await page.getByRole('button', { name: 'Do not contact these sites' }).click();
    await expect(page.getByText(/No research requests were sent/i)).toBeVisible();
    expect(researchCalls).toBe(0);

    await page.getByRole('button', { name: 'Approve & start research' }).click();
    await expect(page.getByText('Deterministic direct API call (fallback)').first()).toBeVisible();
    await page.getByRole('button', { name: 'Draft staff emails →' }).click();
    await expect(page.getByText('Draft — not sent').first()).toBeVisible();
    const body = page.locator('textarea').first();
    await expect(body).not.toContainText('85 cm');
    await expect(body).not.toContainText('CANARY_PRIVATE_85CM');
    await page.getByLabel(/Include my doorway width and personal access notes/i).check();
    await expect(body).toContainText('85 cm');
    await expect(body).toContainText('CANARY_PRIVATE_85CM');
    const occurrences = (await body.inputValue()).match(/85 cm/g) ?? [];
    expect(occurrences).toHaveLength(1);

    await page.getByRole('button', { name: 'Save & export →' }).click();
    await page.getByRole('button', { name: 'Save to browser storage' }).click();
    const saved = page.getByRole('list', { name: 'Saved outings' });
    await expect(saved.getByText('London')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open / Restore' })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Resume saved outing' })).toBeVisible();
    await page.getByRole('button', { name: 'Resume saved outing' }).click();
    await expect(page.getByText('Deterministic direct API call (fallback)').first()).toBeVisible();
    await page.getByRole('button', { name: 'Draft staff emails →' }).click();
    await page.getByRole('button', { name: 'Save & export →' }).click();
    await page.getByRole('button', { name: /Delete saved outing/i }).click();
    await expect(page.getByRole('button', { name: /Delete saved outing/i })).toHaveCount(0);
  });

  test('has no horizontal overflow at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByLabel('Area or city').fill('Edinburgh');
    await page.getByRole('button', { name: 'Find stops →' }).click();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    );
    expect(overflow).toBe(true);
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll('button, a[href], [role="tab"]')]
        .filter((el) => !el.classList.contains('skip-link'))
        .map((el) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        return { w: r.width, h: r.height, visible: r.width > 0 && r.height > 0 };
      }),
    );
    const visible = sizes.filter((s) => s.visible);
    expect(visible.every((s) => s.w >= 24 && s.h >= 24)).toBe(true);
    const primary = await page.getByRole('button', { name: 'Search', exact: true }).boundingBox();
    expect(primary && primary.height >= 44 && primary.width >= 44).toBeTruthy();
  });
});

const LONG_VENUE =
  'Supercalifragilisticexpialidocious-Museum-of-Accessible-Heritage-and-Contemporary-Arts-Foundation Trust';
const LONG_EMAIL =
  'visitor-services-with-a-very-long-address-for-accessibility-enquiries@example-museum-of-accessible-heritage.test';
const LIFT_QUOTE = 'Two passenger lifts serve every floor of the museum.';

async function stubLiftOnlyResearch(page: Page, email: string | null): Promise<void> {
  await page.route('**/api/v1/places/search', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'off', requestId: 'e2e' } }),
    }),
  );
  await page.route('**/api/v1/demo/session', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }),
  );
  await page.route('**/api/v1/research/venue-facts', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...RESEARCH_BODY,
        claims: [
          {
            property: 'lift_present',
            value: true,
            state: 'known',
            supportingQuote: LIFT_QUOTE,
            sourceUrl: 'https://example-museum.test/visit',
            observedOrPublishedAt: null,
            extractionMethod: 'heuristic_fallback',
          },
        ],
        contactEmail: email,
        extractionMode: 'heuristic_fallback',
      }),
    }),
  );
}

async function reachLiftResearch(
  page: Page,
  venueName: string,
  requiredNeeds: string[] = ['Lift access'],
): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Area or city').fill('Edinburgh');
  await page.getByRole('button', { name: 'Find stops →' }).click();
  await page.getByRole('tab', { name: 'Enter official venue website' }).click();
  await page.getByLabel('Venue name').fill(venueName);
  await page.getByLabel('Official venue website URL').fill('https://example-museum.test/');
  await page.getByRole('button', { name: '+ Add this venue' }).click();
  await page.getByRole('button', { name: 'Set dates & needs →' }).click();
  await page.getByLabel('Date').first().fill('2026-12-11');
  for (const need of requiredNeeds) {
    await page.getByRole('group', { name: `Level for ${need}` }).getByText('Required', { exact: true }).click();
  }
  await page.getByRole('button', { name: 'Review & research →' }).click();
  await page.getByRole('button', { name: 'Approve & start research' }).click();
  await expect(page.getByRole('list', { name: /Per-need findings/ })).toBeVisible();
}

async function recordLiftReply(page: Page, answer: 'Yes' | 'No', excerpt: string): Promise<void> {
  const panel = page.locator('.staff-reply').first();
  if (!(await panel.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await panel.locator('summary').click();
  }
  await panel.getByLabel('Date of reply').fill('2026-12-10');
  await panel.getByLabel('Paste the staff reply (or the relevant part)').fill(excerpt);
  await panel.getByLabel('Lift operational for my visit').selectOption({ label: answer });
  await panel.getByRole('button', { name: 'Save staff reply' }).click();
}

test.describe('lift messaging and staff replies', () => {
  test('lift reported on the website is never shown as "no published information"', async ({ page }) => {
    await stubLiftOnlyResearch(page, 'hello@example-museum.test');
    await reachLiftResearch(page, 'Example Museum');
    const row = page.locator('.need-breakdown__row', { hasText: 'Lift access' });
    await expect(row).toContainText(
      'Lift reported on official website (quoted below) — live visit-day operation still needs confirmation.',
    );
    await expect(row).toContainText(LIFT_QUOTE);
    await expect(row).toContainText('Needs confirmation');
    await expect(row).not.toContainText(/no published info/i);
    await expect(page.locator('.research-status-row').getByText('Needs confirmation')).toBeVisible();
  });

  test('a logged staff reply moves the card live, persists, resumes and is exported', async ({ page }) => {
    test.setTimeout(90_000);
    await stubLiftOnlyResearch(page, 'hello@example-museum.test');
    await reachLiftResearch(page, 'Example Museum');
    await page.getByRole('button', { name: 'Draft staff emails →' }).click();
    const card = page.locator('.email-draft-card').first();
    await expect(card.getByText('Needs confirmation')).toBeVisible();
    await expect(page.getByText('Draft — not sent').first()).toBeVisible();

    await card.locator('summary', { hasText: 'Record a staff reply' }).click();
    await expect(card).toContainText(
      'AccessRelay does not send or monitor emails; replies you paste stay in your browser.',
    );
    // An empty submission is rejected with guidance and nothing is recorded.
    await card.getByRole('button', { name: 'Save staff reply' }).click();
    await expect(card.getByRole('alert')).toContainText(/Paste the part of the staff reply/);

    // The staff say the lift is NOT operational: Needs confirmation -> Conflicts.
    await recordLiftReply(page, 'No', 'Hello, sorry - the lift is out of order on the 11th. Regards, Sam');
    await expect(card.getByText('Conflicts with a requirement')).toBeVisible();
    await expect(card).toContainText('Staff reply (logged locally)');

    // Remove it and log a positive reply: -> Meets stated requirements (card stays visible).
    await card.getByRole('button', { name: /Remove staff reply dated 2026-12-10/ }).click();
    await expect(card.getByText('Needs confirmation')).toBeVisible();
    await recordLiftReply(page, 'Yes', 'Hello, the lift is working on the 11th. Regards, Sam');
    await expect(card.getByText('Meets stated requirements')).toBeVisible();
    await expect(card).toContainText(/no confirmation email is needed/i);

    await page.getByRole('button', { name: 'Save & export →' }).click();
    await page.getByRole('button', { name: 'Save to browser storage' }).click();
    await expect(page.getByRole('list', { name: 'Saved outings' })).toBeVisible();

    const stored = await page.evaluate(() => localStorage.getItem('accessrelay-saved-outings') ?? '');
    expect(stored).toContain('the lift is working on the 11th');

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export TXT' }).click();
    const download = await downloadPromise;
    const { readFile } = await import('node:fs/promises');
    const txt = await readFile(await download.path(), 'utf8');
    expect(txt).toContain('Staff reply (logged locally)');
    expect(txt).toContain('the lift is working on the 11th');
    expect(txt).toContain('Reply dated 2026-12-10');

    await page.reload();
    await page.getByRole('button', { name: 'Resume saved outing' }).click();
    const liftRow = page.locator('.need-breakdown__row', { hasText: 'Lift access' });
    await expect(liftRow).toContainText('Meets');
    await expect(liftRow).toContainText('Staff reply (logged locally)');
    await expect(page.locator('.research-status-row').getByText('Meets stated requirements')).toBeVisible();
  });

  test('populated Step 5 stays within 320px with long venue names and emails', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 320, height: 700 });
    await stubLiftOnlyResearch(page, LONG_EMAIL);
    await reachLiftResearch(page, LONG_VENUE);
    await page.getByRole('button', { name: 'Draft staff emails →' }).click();
    await expect(page.getByText('Draft — not sent').first()).toBeVisible();
    const width = () => page.evaluate(() => document.documentElement.scrollWidth);

    expect(await width()).toBeLessThanOrEqual(320);
    await expect(page.getByLabel('To', { exact: true })).toHaveValue(LONG_EMAIL);

    // Also with the staff-reply panel open, filled with unbroken text, and a saved reply listed.
    const card = page.locator('.email-draft-card').first();
    await card.locator('summary', { hasText: 'Record a staff reply' }).click();
    expect(await width()).toBeLessThanOrEqual(320);
    await recordLiftReply(page, 'No', `Unbroken${'x'.repeat(120)} lift out of order https://example-museum.test/${'a'.repeat(80)}`);
    await expect(card.getByText('Conflicts with a requirement')).toBeVisible();
    expect(await width()).toBeLessThanOrEqual(320);

    await page.getByRole('button', { name: 'Save & export →' }).click();
    expect(await width()).toBeLessThanOrEqual(320);
  });
});

test.describe('blocked venue websites', () => {
  const BLOCKED_BODY = {
    schemaVersion: '1.0',
    officialWebsiteUrl: 'https://example-museum.test/visit/accessibility-museum',
    pagesFetched: [],
    claims: [],
    contactEmail: null,
    contactPageUrl: null,
    extractionMode: 'none',
    extractionSummary: { geminiClaims: 0, heuristicClaims: 0 },
    warnings: [
      'This website blocks automated access checks (HTTP 403). Open the official website directly or ask venue staff in Step 5.',
    ],
    emailDomainMatchesWebsite: null,
    fetchStatus: 'blocked_by_site',
    retrievedAt: '2026-12-14T10:00:00.000Z',
  };

  test('shows the callout, honest per-need rows and a working Step 5 draft within 320px', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 320, height: 700 });
    await stubLiftOnlyResearch(page, null);
    // Override the research stub with a blocked_by_site response (registered last, so it wins).
    await page.route('**/api/v1/research/venue-facts', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BLOCKED_BODY) }),
    );
    await reachLiftResearch(page, LONG_VENUE, ['Step-free access', 'Lift access']);
    const width = () => page.evaluate(() => document.documentElement.scrollWidth);

    const notice = page.locator('.research-blocked-notice');
    await expect(notice).toContainText('This website blocks automated access checks.');
    const link = notice.getByRole('link', { name: 'the official website' });
    await expect(link).toHaveAttribute('href', 'https://example-museum.test/');
    await expect(link).toHaveAttribute('rel', /noopener/);
    const box = await link.boundingBox();
    expect(box && box.height >= 24).toBeTruthy();
    await expect(page.getByText(/No accessibility claims could be extracted/)).toHaveCount(0);

    const rows = page.locator('.need-breakdown__row');
    await expect(rows).toHaveCount(2);
    for (const i of [0, 1]) {
      await expect(rows.nth(i)).toContainText('Needs confirmation');
      await expect(rows.nth(i)).toContainText('Not checked');
      await expect(rows.nth(i)).not.toContainText(/no published info/i);
    }
    await expect(page.locator('.research-status-row').getByText('Needs confirmation')).toBeVisible();
    expect(await width()).toBeLessThanOrEqual(320);

    const summary = page.locator('.research-warnings summary').first();
    const summaryBox = await summary.boundingBox();
    expect(summaryBox && summaryBox.height >= 28).toBeTruthy();

    await page.getByRole('button', { name: 'Draft staff emails →' }).click();
    await expect(page.getByText('Draft — not sent').first()).toBeVisible();
    await expect(page.locator('textarea').first()).not.toHaveValue('');
    await expect(page.getByLabel('To', { exact: true })).toHaveValue('');
    expect(await width()).toBeLessThanOrEqual(320);
  });
});

