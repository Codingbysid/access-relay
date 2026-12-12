import { expect, test } from '@playwright/test';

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
