import { expect, test, type Page } from '@playwright/test';

/**
 * Sprint 2: derived decisions, draft reconciliation, clipboard fallback, focus handling, and
 * 320px reflow / target-size checks across every populated step.
 */

const LONG_NAME = 'The Extraordinarily Long Named Museum of Accessible Heritage and Contemporary Arts';
const LONG_URL =
  'https://example-museum.test/visit/plan-your-visit/accessibility/information-for-visitors-with-reduced-mobility';

const RESEARCH_BODY = {
  schemaVersion: '1.0',
  officialWebsiteUrl: 'https://example-museum.test/',
  pagesFetched: [{ url: 'https://example-museum.test/', retrievedAt: '2026-12-11T00:00:00.000Z' }],
  claims: [
    {
      property: 'step_free_entrance',
      value: true,
      state: 'known',
      supportingQuote: 'The main entrance is step-free.',
      sourceUrl: 'https://example-museum.test/access',
      observedOrPublishedAt: null,
      extractionMethod: 'heuristic_fallback',
    },
  ],
  contactEmail: 'visitor-services-with-a-very-long-address@example-museum-of-accessible-heritage.test',
  contactPageUrl: 'https://example-museum.test/contact',
  extractionMode: 'heuristic_fallback',
  warnings: [],
  emailDomainMatchesWebsite: true,
};

async function stubApis(page: Page): Promise<void> {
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
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(RESEARCH_BODY) }),
  );
}

async function addWebsiteStop(page: Page, name: string, url: string): Promise<void> {
  await page.getByLabel('Venue name').fill(name);
  await page.getByLabel('Official venue website URL').fill(url);
  await page.getByRole('button', { name: '+ Add this venue' }).click();
}

async function reachStep2(page: Page): Promise<void> {
  await stubApis(page);
  await page.goto('/');
  await page.getByLabel('Area or city').fill('Edinburgh');
  await page.getByRole('button', { name: 'Find stops →' }).click();
  await page.getByRole('tab', { name: 'Enter official venue website' }).click();
}

async function reachResearched(page: Page, needLevel: 'Required' | 'Preference' = 'Required'): Promise<void> {
  await reachStep2(page);
  await addWebsiteStop(page, 'Example Museum', 'https://example-museum.test/');
  await page.getByRole('button', { name: 'Set dates & needs →' }).click();
  await page.getByLabel('Date').first().fill('2026-12-11');
  await page.getByLabel('Arrival time').first().fill('10:00');
  await page.getByLabel('Departure time').first().fill('12:00');
  await page.getByRole('group', { name: 'Level for Step-free access' }).getByText(needLevel, { exact: true }).click();
  await page.getByRole('group', { name: 'Level for Lift access' }).getByText('Required', { exact: true }).click();
  await page.getByRole('button', { name: 'Review & research →' }).click();
  await page.getByRole('button', { name: 'Approve & start research' }).click();
  await expect(page.getByRole('list', { name: /Per-need findings/ })).toBeVisible();
}

async function measure(page: Page, label: string): Promise<void> {
  const report = await page.evaluate(() => {
    const doc = document.documentElement;
    const offenders = [...document.body.querySelectorAll<HTMLElement>('*')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return (r.right > doc.clientWidth + 1 && !el.closest('.planner-step-nav') && !el.classList.contains('skip-link')) || (r.left < -1 && r.width > 0 && !el.classList.contains('skip-link'));
      })
            .map((el) => `${el.tagName.toLowerCase()}.${el.className}@${Math.round(el.getBoundingClientRect().right)}/w${Math.round(el.getBoundingClientRect().width)}`);
    for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
      if (el.closest('.planner-step-nav') || el.classList.contains('skip-link')) continue;
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible' && el.clientWidth > 0) {
        offenders.push(`${el.tagName.toLowerCase()}.${el.className}:content${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    const small: string[] = [];
    const smallPrimary: string[] = [];
    const interactive = document.querySelectorAll<HTMLElement>(
      'a[href], button, select, textarea, summary, [role="tab"], input:not(.sr-only):not([type="hidden"])',
    );
    interactive.forEach((el) => {
      if (el.classList.contains('skip-link')) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') return;
      const name = `${el.tagName.toLowerCase()}.${el.className}:${(el.textContent ?? '').trim().slice(0, 24)}`;
      const isCheck = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');
      if (r.width < 24 || r.height < 24) small.push(`${name} ${Math.round(r.width)}x${Math.round(r.height)}`);
      const needs44 =
        el instanceof HTMLButtonElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLInputElement && !isCheck) ||
        el.getAttribute('role') === 'tab' ||
        /\bbtn-(primary|secondary|ghost)\b/.test(el.className);
      if (needs44 && !(el instanceof HTMLButtonElement && el.disabled) && (r.height < 43.5 || (el instanceof HTMLButtonElement && r.width < 43.5))) {
        smallPrimary.push(`${name} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    });
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, offenders, small, smallPrimary };
  });
  expect(report.scrollWidth, `${label}: horizontal overflow ${report.offenders.join(', ')}`).toBeLessThanOrEqual(320);
  expect(report.small, `${label}: targets under 24px`).toEqual([]);
  expect(report.smallPrimary, `${label}: primary/nav/form controls under 44px`).toEqual([]);
}

test.describe('Sprint 2 planner behaviour', () => {
  test('editing needs or dates after research updates decisions immediately', async ({ page }) => {
    await reachResearched(page);
    const findings = page.getByRole('list', { name: /Per-need findings/ });
    await expect(findings).toContainText('Step-free access');
    await expect(findings.locator('.need-breakdown__row--meets')).toHaveCount(1);

    // Edit Step 3 after research: step-free no longer required, doorway width now required.
    await page.getByRole('button', { name: /Dates & needs/ }).click();
    await page.getByRole('group', { name: 'Level for Step-free access' }).getByText("I don't know", { exact: true }).click();
    await page.getByRole('group', { name: 'Level for Clear doorway width' }).getByText('Required', { exact: true }).click();
    await page.getByRole('button', { name: 'Review & research →' }).click();
    // No new research was requested; the existing evidence is re-evaluated against the new needs.
    await expect(page.getByRole('button', { name: 'Approve & start research' })).toHaveCount(0);
    await expect(page.getByRole('list', { name: /Per-need findings/ })).toContainText('Doorway');
    await expect(page.getByRole('list', { name: /Per-need findings/ }).locator('.need-breakdown__row--meets')).toHaveCount(0);

    // A date change marks time-sensitive evidence for refresh without discarding it.
    await page.getByRole('button', { name: /Dates & needs/ }).click();
    await page.getByLabel('Date').first().fill('2026-12-20');
    await page.getByRole('button', { name: 'Review & research →' }).click();
    await expect(page.getByText('Research may be out of date.')).toBeVisible();
    await expect(page.getByRole('button', { name: /Refresh research for Example Museum/ })).toBeVisible();
  });

  test('free-text notes are shown as noted, never assessed', async ({ page }) => {
    await reachStep2(page);
    await addWebsiteStop(page, 'Example Museum', 'https://example-museum.test/');
    await page.getByRole('button', { name: 'Set dates & needs →' }).click();
    await page.locator('#unassessed-text').fill('step-free entrance please');
    await page.getByRole('button', { name: 'Review & research →' }).click();
    await page.getByRole('button', { name: 'Approve & start research' }).click();
    const row = page.locator('.need-breakdown__row', { hasText: 'Other access needs' });
    await expect(row).toContainText('Noted — not assessed');
    await expect(row).toContainText('Never matched against website text');
  });

  test('manual email edits survive reconciliation and are flagged when the suggestion moves', async ({ page }) => {
    await reachResearched(page);
    await page.getByRole('button', { name: 'Draft staff emails →' }).click();
    const body = page.locator('textarea').first();
    await expect(body).toContainText('lift is working');
    await body.fill('My own hand-written message.');

    await page.getByRole('button', { name: /Dates & needs/ }).click();
    await page.getByRole('group', { name: 'Level for Accessible parking' }).getByText('Required', { exact: true }).click();
    await page.getByRole('button', { name: 'Review & research →' }).click();
    await page.getByRole('button', { name: 'Draft staff emails →' }).click();

    await expect(page.locator('textarea').first()).toHaveValue('My own hand-written message.');
    await expect(page.getByText(/Your research or needs changed after you edited/)).toBeVisible();
    await page.getByRole('button', { name: /Replace with updated suggestion/ }).click();
    await expect(page.locator('textarea').first()).toContainText('parking');
  });

  test('clipboard failure shows an accessible alert and selects the message', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('denied')) },
      });
    });
    await reachResearched(page);
    await page.getByRole('button', { name: 'Draft staff emails →' }).click();
    await page.getByRole('button', { name: 'Copy draft' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Couldn.t copy automatically/ })).toBeVisible();
    const selected = await page.evaluate(() => {
      const el = document.activeElement as HTMLTextAreaElement | null;
      return {
        tag: el?.tagName,
        selection: el ? el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0).length : 0,
        length: el?.value.length ?? 0,
      };
    });
    expect(selected.tag).toBe('TEXTAREA');
    expect(selected.selection).toBe(selected.length);
  });

  test('radio pills show a focus ring and selected hover stays readable', async ({ page }) => {
    await reachStep2(page);
    await addWebsiteStop(page, 'Example Museum', 'https://example-museum.test/');
    await page.getByRole('button', { name: 'Set dates & needs →' }).click();
    const group = page.getByRole('group', { name: 'Level for Step-free access' });
    await group.getByText('Required', { exact: true }).click();
    await page.keyboard.press('ArrowRight');
    const focused = await page.evaluate(() => {
      const pill = document.activeElement?.closest('.need-level-option') as HTMLElement | null;
      return pill ? getComputedStyle(pill).outlineStyle + ' ' + getComputedStyle(pill).outlineWidth : null;
    });
    expect(focused).toBe('solid 2px');

    const selected = group.locator('.need-level-option--selected');
    await selected.hover();
    await expect
      .poll(() =>
        selected.evaluate((el) => {
          const s = getComputedStyle(el);
          return { bg: s.backgroundColor, fg: s.color };
        }),
      )
      .toEqual({ bg: 'rgb(11, 71, 64)', fg: 'rgb(255, 255, 255)' });
  });

  test('closing the Protocol Inspector returns focus to its opener', async ({ page }) => {
    await reachResearched(page);
    const opener = page.getByRole('button', { name: 'Protocol Inspector' });
    await opener.focus();
    await opener.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
});

test.describe('320px reflow and target sizes, all populated steps', () => {
  test('no horizontal overflow and adequate targets on steps 1-6', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await stubApis(page);
    await page.goto('/');

    // Skip link: reachable by keyboard and large enough once focused.
    await page.keyboard.press('Tab');
    const skip = await page.locator('.skip-link').boundingBox();
    expect(skip && skip.height >= 24 && skip.width >= 24).toBeTruthy();

    await page.getByLabel('Area or city').fill('Edinburgh, Scotland, United Kingdom');
    await measure(page, 'step 1');
    await page.getByRole('button', { name: 'Find stops →' }).click();

    await page.getByRole('tab', { name: 'Enter official venue website' }).click();
    await addWebsiteStop(page, LONG_NAME, LONG_URL);
    await addWebsiteStop(page, 'Riverside Hall', 'https://riverside-hall.test/');
    await measure(page, 'step 2');

    await page.getByRole('button', { name: 'Set dates & needs →' }).click();
    await page.getByRole('group', { name: 'Level for Clear doorway width' }).getByText('Required', { exact: true }).click();
    await page.locator('#unassessed-text').fill('A long free-text note about needing a level drop-off close to the entrance');
    await measure(page, 'step 3');

    await page.getByRole('button', { name: 'Review & research →' }).click();
    await measure(page, 'step 4 (consent)');
    await page.getByRole('button', { name: 'Approve & start research' }).click();
    await expect(page.getByRole('list', { name: /Per-need findings/ }).first()).toBeVisible();
    await measure(page, 'step 4 (results)');

    await page.getByRole('button', { name: 'Draft staff emails →' }).click();
    await expect(page.getByText('Draft — not sent').first()).toBeVisible();
    await measure(page, 'step 5');

    await page.getByRole('button', { name: 'Save & export →' }).click();
    await page.getByRole('button', { name: 'Save to browser storage' }).click();
    await expect(page.getByRole('list', { name: 'Saved outings' })).toBeVisible();
    await measure(page, 'step 6');
  });
});

test.describe('demo workspace targets', () => {
  test('?demo=1 has adequate targets and no overflow at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/?demo=1');
    await expect(page.locator('#main-content')).toBeVisible();
    await measure(page, 'demo');
  });
});
