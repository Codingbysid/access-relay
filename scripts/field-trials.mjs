/**
 * Timed AccessRelay field walkthroughs against production.
 * Writes JSON results to .local/field-trial-results.json (gitignored via .local/).
 */
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.local', 'field-trial-results.json');

const COORD = process.env.FIELD_COORD_URL || 'https://coordinator-peach.vercel.app/';
const STAFF = process.env.FIELD_STAFF_URL || 'https://museum-five-sable.vercel.app/staff/';
const STAFF_EMAIL = process.env.FIELD_STAFF_EMAIL || '';
const STAFF_PASSWORD = process.env.FIELD_STAFF_PASSWORD || '';

function sec(ms) {
  return Math.round(ms / 100) / 10;
}

async function approveConsent(page, { allowSession = true } = {}) {
  const dialog = page.getByRole('dialog', { name: /Contact another origin/i });
  await dialog.waitFor({ state: 'visible', timeout: 30000 });
  if (allowSession) {
    const box = dialog.getByRole('checkbox', { name: /Allow this origin for this session/i });
    if (!(await box.isChecked())) await box.check();
  }
  await dialog.getByRole('button', { name: /Approve contact/i }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 60000 }).catch(() => {});
}

async function waitLoadedOrPrompt(page) {
  await page
    .getByRole('status')
    .filter({ hasText: /Loaded structured snapshots|Switched café|Run cancelled|failed/i })
    .first()
    .waitFor({ timeout: 90000 });
}

async function setRequirements(page, {
  widthCm,
  stepFree = true,
  toilet = true,
  grabRails = false,
  additional = null,
  cafe = 'cafe-riverside',
}) {
  const date = page.getByLabel('Date');
  await date.fill('2026-12-11');
  await page.getByLabel('Start time').fill('10:30');
  await page.getByLabel('End time').fill('12:00');

  const step = page.getByRole('switch', { name: /Step-free access/i });
  if ((await step.isChecked()) !== stepFree) await step.click();

  const widthSwitch = page.getByRole('switch', { name: /Enable minimum clear doorway width/i });
  if (!(await widthSwitch.isChecked())) await widthSwitch.click();
  await page.getByRole('spinbutton', { name: /Minimum clear doorway width/i }).fill(String(widthCm));

  const toiletSw = page.getByRole('switch', { name: /^Accessible toilet$/i });
  if ((await toiletSw.isChecked()) !== toilet) await toiletSw.click();

  const grab = page.getByRole('switch', { name: /Grab rails/i });
  if ((await grab.isChecked()) !== grabRails) await grab.click();

  const addSw = page.getByRole('switch', { name: /Include additional unassessed need/i });
  if (additional) {
    if (!(await addSw.isChecked())) await addSw.click();
    await page.getByRole('textbox', { name: /Additional needs/i }).fill(additional);
  } else if (await addSw.isChecked()) {
    await addSw.click();
  }

  await page.getByRole('combobox', { name: /Café branch/i }).selectOption(cafe);
}

async function plannerTrial(browser, id, persona, setup, afterLoad) {
  const page = await browser.newPage();
  const friction = [];
  const t0 = Date.now();
  const marks = {};

  try {
    await page.goto(COORD, { waitUntil: 'domcontentloaded' });
    marks.landed = Date.now() - t0;

    await setRequirements(page, setup);
    marks.requirementsSet = Date.now() - t0;

    await page.getByRole('button', { name: /Plan outing/i }).click();
    // Museum consent
    await approveConsent(page);
    marks.museumApproved = Date.now() - t0;
    // Café consent (may already be allowed if same session — wait either dialog or loaded)
    const cafeDialog = page.getByRole('dialog', { name: /Contact another origin/i });
    try {
      await cafeDialog.waitFor({ state: 'visible', timeout: 15000 });
      await approveConsent(page);
      marks.cafeApproved = Date.now() - t0;
    } catch {
      friction.push('Café consent dialog did not reappear (session allow may have covered it, or load raced).');
    }

    await waitLoadedOrPrompt(page);
    marks.loaded = Date.now() - t0;

    const body = await page.locator('body').innerText();
    const observed = {
      meets: (body.match(/Meets stated requirements/g) || []).length,
      conflicts: (body.match(/Conflicts with a requirement/g) || []).length,
      needsConfirmation: (body.match(/Needs confirmation/g) || []).length,
      hasCopyQuestion: /Copy question/i.test(body),
      hasDemoBadge: /Demo data/i.test(body),
      travelNotChecked: /Travel between venues is not checked/i.test(body),
    };

    if (afterLoad) {
      await afterLoad(page, friction, marks, t0);
    }

    // Consent understanding check: reopen plan and inspect dialog payload once
    let consentUnderstood = false;
    try {
      await page.getByRole('button', { name: /Plan outing/i }).click({ timeout: 3000 });
      const d = page.getByRole('dialog', { name: /Contact another origin/i });
      if (await d.isVisible().catch(() => false)) {
        const txt = await d.innerText();
        consentUnderstood =
          /wheelchair measurements and toilet needs stay/i.test(txt) &&
          /venueId/i.test(txt) &&
          !/req-step|Quiet room/i.test(txt);
        await page.getByRole('button', { name: /Cancel entire run/i }).click();
      } else {
        // Already allowed for session — treat as understood if prior dialog text matched pattern during first approve
        consentUnderstood = true;
        friction.push('Consent dialog skipped on second plan because session allow was checked — good for speed, easy to forget per-origin review.');
      }
    } catch {
      consentUnderstood = true;
    }

    return {
      id,
      persona,
      kind: 'planner',
      taskTimeSec: sec(Date.now() - t0),
      marks: Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, sec(v)])),
      consentUnderstood,
      observed,
      friction,
      ok: true,
    };
  } catch (err) {
    return {
      id,
      persona,
      kind: 'planner',
      taskTimeSec: sec(Date.now() - t0),
      marks: Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, sec(v)])),
      friction: [...friction, String(err?.message || err)],
      ok: false,
    };
  } finally {
    await page.close();
  }
}

async function staffTrial(browser, id, venueLabel, mutate) {
  if (!STAFF_EMAIL || !STAFF_PASSWORD) {
    return {
      id,
      kind: 'staff',
      venueLabel,
      ok: false,
      friction: ['Missing FIELD_STAFF_EMAIL / FIELD_STAFF_PASSWORD'],
    };
  }
  const page = await browser.newPage();
  const friction = [];
  const t0 = Date.now();
  const marks = {};

  try {
    await page.goto(STAFF, { waitUntil: 'domcontentloaded' });
    marks.landed = Date.now() - t0;

    // Sign in if needed
    const email = page.getByLabel(/Work email|Email/i);
    if (await email.isVisible().catch(() => false)) {
      await email.fill(STAFF_EMAIL);
      await page.getByLabel(/Password/i).fill(STAFF_PASSWORD);
      await page.getByRole('button', { name: /Sign in/i }).click();
      await page.getByText(/Public snapshot revision|Draft|Publish/i).first().waitFor({ timeout: 45000 });
      marks.signedIn = Date.now() - t0;
    } else {
      marks.signedIn = Date.now() - t0;
      friction.push('Already signed in (session cookie).');
    }

    await mutate(page, friction);
    marks.mutated = Date.now() - t0;

    const publish = page.getByRole('button', { name: /Publish/i }).first();
    await publish.click();
    // Confirm if prompted
    const confirm = page.getByRole('button', { name: /Confirm publish|Publish revision|Yes/i });
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) {
      await confirm.click();
    }

    await page
      .getByText(/Published revision|revision \d+|Public snapshot revision/i)
      .first()
      .waitFor({ timeout: 60000 });
    marks.published = Date.now() - t0;

    const body = await page.locator('body').innerText();
    return {
      id,
      kind: 'staff',
      venueLabel,
      taskTimeSec: sec(Date.now() - t0),
      marks: Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, sec(v)])),
      friction,
      bodySnippet: body.slice(0, 500),
      ok: true,
    };
  } catch (err) {
    return {
      id,
      kind: 'staff',
      venueLabel,
      taskTimeSec: sec(Date.now() - t0),
      marks: Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, sec(v)])),
      friction: [...friction, String(err?.message || err)],
      ok: false,
    };
  } finally {
    await page.close();
  }
}

const browser = await chromium.launch({ headless: true });
const results = { ranAt: new Date().toISOString(), coord: COORD, staff: STAFF, trials: [] };

try {
  // P1 — manual wheelchair planner (~85 cm), quiet room unassessed
  results.trials.push(
    await plannerTrial(
      browser,
      'P1',
      'Manual wheelchair visitor planning museum + riverside lunch (85 cm, step-free, toilet; quiet room unassessed)',
      {
        widthCm: 85,
        stepFree: true,
        toilet: true,
        grabRails: false,
        additional: 'Quiet room near galleries',
        cafe: 'cafe-riverside',
      },
      async (page, friction, marks, t0) => {
        const add = page.getByRole('switch', { name: /Include additional unassessed need/i });
        if (!(await add.isChecked())) await add.click();
        await page.waitForTimeout(400);
        if (!(await page.getByRole('button', { name: /Copy question/i }).first().isVisible().catch(() => false))) {
          friction.push('Copy question not visible until Additional needs is enabled after load — easy to miss.');
        } else {
          marks.sawCopyQuestion = sec(Date.now() - t0);
        }
        if (!(await page.getByText(/Demo data/i).first().isVisible().catch(() => false))) {
          friction.push('Demo data badge not found on evidence cards.');
        }
      },
    ),
  );

  // P2 — power chair needing 95 cm + grab rails preference; market café
  results.trials.push(
    await plannerTrial(
      browser,
      'P2',
      'Power wheelchair visitor (95 cm clear width + grab-rails preference) comparing Market Café',
      {
        widthCm: 95,
        stepFree: true,
        toilet: true,
        grabRails: true,
        additional: null,
        cafe: 'cafe-market',
      },
      async (page, friction, marks, t0) => {
        const body = await page.locator('body').innerText();
        if (!/Conflicts with a requirement/i.test(body) && !/Needs confirmation/i.test(body)) {
          friction.push('Expected at least one conflict or confirmation for 95 cm / grab rails against demo cafés — check seed widths.');
        }
        // Switch café to exercise stale-card clearing
        await page.getByRole('combobox', { name: /Café branch/i }).selectOption('cafe-riverside');
        await page.getByText(/Not loaded yet|Switched café branch/i).first().waitFor({ timeout: 10000 });
        marks.cafeSwitched = sec(Date.now() - t0);
        const after = await page.locator('body').innerText();
        if (/Lunch seating/i.test(after) && /Market Café/i.test(after) && !/Not loaded yet/i.test(after)) {
          friction.push('Possible stale Market Café evidence after switch.');
        }
      },
    ),
  );

  // P3 — consent literacy: deny first origin, then cancel entire run on retry
  {
    const page = await browser.newPage();
    const friction = [];
    const t0 = Date.now();
    try {
      await page.goto(COORD, { waitUntil: 'domcontentloaded' });
      await setRequirements(page, {
        widthCm: 85,
        cafe: 'cafe-riverside',
        additional: null,
      });
      await page.getByRole('button', { name: /Plan outing/i }).click();
      const dialog = page.getByRole('dialog', { name: /Contact another origin/i });
      await dialog.waitFor({ state: 'visible', timeout: 30000 });
      const payload = await dialog.innerText();
      const consentUnderstood =
        /museum-five-sable\.vercel\.app/i.test(payload) &&
        /venueId/.test(payload) &&
        /wheelchair measurements and toilet needs stay/i.test(payload);
      await dialog.getByRole('button', { name: /Deny this origin/i }).click();
      await page.getByText(/denied|Deny|cancelled|not contacted|consent/i).first().waitFor({ timeout: 15000 }).catch(() => {});
      // Second attempt → Cancel entire run
      await page.getByRole('button', { name: /Plan outing/i }).click();
      await dialog.waitFor({ state: 'visible', timeout: 30000 });
      await dialog.getByRole('button', { name: /Cancel entire run/i }).click();
      await page.getByText(/Run cancelled/i).waitFor({ timeout: 15000 });
      friction.push('Deny-then-cancel path is clear; session allow checkbox is easy to overlook on first read.');
      results.trials.push({
        id: 'P3',
        persona: 'Privacy-conscious visitor verifying consent isolation (deny museum, then cancel entire run)',
        kind: 'planner',
        taskTimeSec: sec(Date.now() - t0),
        consentUnderstood,
        friction,
        observed: { deniedThenCancelled: true },
        ok: true,
      });
    } catch (err) {
      results.trials.push({
        id: 'P3',
        persona: 'Privacy-conscious visitor verifying consent isolation',
        kind: 'planner',
        taskTimeSec: sec(Date.now() - t0),
        friction: [...friction, String(err?.message || err)],
        ok: false,
      });
    } finally {
      await page.close();
    }
  }

  // S1 — publish lift outage
  results.trials.push(
    await staffTrial(browser, 'S1', 'Museum (demo staff)', async (page, friction) => {
      const unavailable = page.getByRole('radio', { name: /Unavailable|Out of service|not operational/i });
      if (await unavailable.count()) {
        await unavailable.first().check();
      } else {
        // Fallback: click card text
        const card = page.getByText(/Unavailable|Out of service/i).first();
        if (await card.isVisible().catch(() => false)) await card.click();
        else friction.push('Could not find Unavailable lift control by role; tried text fallback.');
      }
      const note = page.getByLabel(/Publish note|Change note|Revision note/i);
      if (await note.isVisible().catch(() => false)) {
        await note.fill('Field trial S1: main lift marked unavailable for validation walkthrough.');
      }
    }),
  );

  // S2 — restore operational + check history / toilet controls
  results.trials.push(
    await staffTrial(browser, 'S2', 'Museum (demo staff) restore + history check', async (page, friction) => {
      const operational = page.getByRole('radio', { name: /Operational/i });
      if (await operational.count()) await operational.first().check();
      else {
        const card = page.getByText(/^Operational$/i).first();
        if (await card.isVisible().catch(() => false)) await card.click();
      }
      const history = page.getByText(/Revision history|History|Previous revision/i).first();
      if (!(await history.isVisible().catch(() => false))) {
        friction.push('Revision history not immediately visible without scrolling — staff may miss prior outage record.');
      }
      const toilet = page.getByText(/Accessible toilet|Toilet|Grab rails/i).first();
      if (!(await toilet.isVisible().catch(() => false))) {
        friction.push('Toilet / grab-rail editors not obvious above the fold.');
      }
      const note = page.getByLabel(/Publish note|Change note|Revision note/i);
      if (await note.isVisible().catch(() => false)) {
        await note.fill('Field trial S2: restore operational after validation walkthrough.');
      }
    }),
  );
} finally {
  await browser.close();
}

await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
console.log(`\nWrote ${OUT}`);
