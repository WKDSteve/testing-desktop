import { readFileSync } from 'node:fs';
import type { Locator } from '@playwright/test';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';
import AxeBuilder from '@axe-core/playwright';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { BETA_SPEC, origin, pairingLink, writeRun } from './hub';

// The page against the real hub and the real engine (e2e/hub.ts): the fleet of the tests' repositories, red ones first,
// a repository with its red cases, hostile output as text, the pairing, and nothing the page must not do (a request
// to anywhere but the hub, a broken policy, an error in the console, a read that repeats itself).

test.use({ locale: 'en-US' });

const state = (): { config: string; token: string; root: string } =>
  JSON.parse(readFileSync(STATE, 'utf8')) as { config: string; token: string; root: string };

/** Everything the page writes to the console as an error, and every request that leaves for elsewhere. */
async function watch(page: Page): Promise<{ errors: string[]; foreign: string[]; fleetReads: () => number }> {
  const errors: string[] = [];
  const foreign: string[] = [];
  let reads = 0;
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.origin !== origin()) foreign.push(r.url());
    if (url.pathname === '/api/testing/fleet') reads += 1;
  });
  await watchViolations(page);
  return { errors, foreign, fleetReads: () => reads };
}

/**
 * Whether an element is seen whole: its box lies in the window and in the box of every element around it that clips
 * what overflows it (an `overflow` other than `visible`).
 */
async function wholeInView(el: Locator): Promise<boolean> {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const inside = (b: { left: number; top: number; right: number; bottom: number }) =>
      r.left >= b.left - 1 && r.top >= b.top - 1 && r.right <= b.right + 1 && r.bottom <= b.bottom + 1;
    if (!inside({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })) return false;
    for (let up = node.parentElement; up && up !== document.documentElement; up = up.parentElement) {
      const s = getComputedStyle(up);
      if ((s.overflowX !== 'visible' || s.overflowY !== 'visible') && !inside(up.getBoundingClientRect())) return false;
    }
    return true;
  });
}

// Its waits for the real engine have the patience of e2e/patience.ts.
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

async function openPaired(page: Page): Promise<void> {
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
}

test('no column of the overview moves when the answer of the runner guard comes', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/testing/guard', async (route) => {
    await held;
    await route.continue();
  });
  await openPaired(page);
  const headers = page.getByRole('columnheader');
  await expect(headers).toHaveCount(6);
  const places = (): Promise<number[]> => headers.evaluateAll((all) => all.map((h) => Math.round(h.getBoundingClientRect().left)));
  const before = await places();
  const answered = page.waitForResponse('**/api/testing/guard');
  release();
  await answered;
  await expect(page.getByRole('row', { name: /beta\.nvim/ }).getByRole('cell').last()).not.toHaveText('');
  expect(await places()).toEqual(before);
});

test('the columns of the overview stay when the runner guard cannot be read, and its word says that no mode is known', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/testing/guard', async (route) => {
    await held;
    await route.fulfill({ status: 502, json: { error: { code: 'engine_failed', message: 'no answer' } } });
  });
  await openPaired(page);
  const headers = page.getByRole('columnheader');
  await expect(headers).toHaveCount(6);
  const places = (): Promise<number[]> => headers.evaluateAll((all) => all.map((h) => Math.round(h.getBoundingClientRect().left)));
  const before = await places();
  release();
  await expect(page.getByRole('row', { name: /beta\.nvim/ }).locator('.tip').last()).toHaveAttribute('data-hint', /^No mode is known/);
  expect(await places()).toEqual(before);
});

test('the overview shows the released repositories, red first, and leaves the private one out', async ({ page }) => {
  const seen = await watch(page);
  await openPaired(page);
  const names = await page.getByRole('rowheader').allInnerTexts();
  expect(names).toEqual(['alpha.nvim', 'hostile.nvim', 'beta.nvim']);
  // The icon in the bar is really drawn: the policy of the page lets it through.
  await expect.poll(() => page.locator('.brand img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByText('secret.nvim')).toHaveCount(0);
  await expect(page.getByText('1 repository is not released by the data classes of this device and is not shown.')).toBeVisible();
  await expect(page.getByRole('row', { name: /alpha\.nvim/ })).toContainText('1 failed');
  await expect(page.getByRole('row', { name: /beta\.nvim/ })).toContainText('green');
  // The CI was not asked by this hub: it says so instead of showing a state.
  await expect(page.getByRole('row', { name: /beta\.nvim/ })).toContainText('not asked');

  // The word of a cell is explained for its repository: on hover as a sentence (the hint popup of the page), and to a
  // screen reader after the word.
  const cell = page.getByRole('row', { name: /alpha\.nvim/ }).getByRole('cell').first();
  const tip = cell.locator('.tip');
  const sentence = 'The last local run of alpha.nvim is red: 1 failed (failures, errors, time-outs and crashes).';
  await expect(tip).toHaveAttribute('data-hint', sentence);
  await expect(cell).toContainText(sentence);
  const popup = page.locator('#hint-tip');
  await expect(popup).toBeHidden();
  await tip.hover();
  await expect(popup).toHaveText(sentence);
  expect(await wholeInView(popup)).toBe(true);
  await page.getByRole('heading', { name: 'Repositories' }).hover();
  await expect(popup).toBeHidden();

  // The last cell of the last row: the table scrolls sideways (`overflow-x: auto`), which clips downwards too; the
  // sentence is read whole all the same, inside the window.
  const tips = page.getByRole('row', { name: /beta\.nvim/ }).locator('.tip');
  const notAsked = 'GitHub was not asked about beta.nvim: no token, or switched off (see Help).';
  await expect(tips.and(page.locator(`[data-hint="${notAsked}"]`))).toHaveCount(3); // one for each system
  // the column of the runner guard is the last one
  const last = tips.last();
  const noMode = 'No mode is known: GitHub does not know this repository or was not asked, or testing.nvim does not say.';
  await expect(last).toHaveAttribute('data-hint', noMode);
  await last.hover();
  await expect(popup).toHaveText(noMode);
  expect(await wholeInView(popup)).toBe(true);
  await page.getByRole('heading', { name: 'Repositories' }).hover();
  await expect(popup).toBeHidden();

  // A read of the fleet is one read: nothing asks again by itself.
  const before = seen.fleetReads();
  await page.waitForTimeout(1000);
  expect(seen.fleetReads()).toBe(before);
  expect(before).toBe(1);

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a run in a terminal shows on the page without anyone asking, also in the repository that is open', async ({ page }) => {
  const seen = await watch(page);
  const { root } = state();
  await openPaired(page);
  const row = page.getByRole('row', { name: /beta\.nvim/ });
  await expect(row).toContainText('green');
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  // Read before the run is written: the read of the opening would show it too, and the event would have proven nothing.
  await expect(page.locator('.summary')).toBeVisible(ENGINE);
  const reads = seen.fleetReads();
  try {
    writeRun(root, 'beta.nvim', ['describe("beta", function()', '  it("broke", function()', '    assert.is_true(false)', '  end)', 'end)'].join('\n'));
    await expect(page.locator('ol.cases').getByText('broke').first()).toBeVisible(ENGINE);
    expect(seen.fleetReads()).toBeGreaterThan(reads);
  } finally {
    writeRun(root, 'beta.nvim', BETA_SPEC);
  }
  // It is no red case any more; the log of the runs still says that it was.
  await expect(page.locator('ol.cases').getByText('broke')).toHaveCount(0, ENGINE);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('the filter shows the red ones, the search a part of the name', async ({ page }) => {
  await openPaired(page);
  await page.getByLabel('Only red').check();
  expect(await page.getByRole('rowheader').allInnerTexts()).toEqual(['alpha.nvim', 'hostile.nvim']);
  await page.getByLabel('Only red').uncheck();
  await page.getByRole('searchbox', { name: 'Find a repository' }).fill('BET');
  expect(await page.getByRole('rowheader').allInnerTexts()).toEqual(['beta.nvim']);
});

test('a repository shows its red cases with what was expected and what came', async ({ page }) => {
  const seen = await watch(page);
  await openPaired(page);
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible(ENGINE);
  await expect(page.getByRole('heading', { name: 'Red cases' })).toBeVisible(ENGINE);
  const item = page.getByRole('listitem').filter({ hasText: 'alpha › adds' });
  await expect(item).toBeVisible(ENGINE);
  await expect(item).toContainText('Expected');
  await expect(item).toContainText('3');
  await expect(item).toContainText('Actual');
  await expect(item).toContainText('2');
  // The log of the runs: this run was made for the test, so it is there, with its result.
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible(ENGINE);
  const runs = page.getByRole('table').filter({ hasText: 'Duration' });
  await expect(runs.getByRole('row').nth(1)).toContainText('red');
  // The engine names the slowest cases of that run.
  // The folder is `tests`; Windows does not tell it from the `TESTS` of the sheets beside it.
  await expect(page.getByRole('list', { name: 'Slowest cases' })).toContainText(/tests\//i);
  // The findings of the same run: read by their own route, shown below the cases.
  await expect(page.getByRole('heading', { name: 'Findings' })).toBeVisible(ENGINE);
  await expect(page.locator('ul.findings > li').filter({ hasText: 'alpha' }).first()).toBeVisible(ENGINE);
  await page.getByRole('button', { name: /All repositories/ }).click();
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the slowest cases and the reasons of the skips are those of the run that is chosen, also after a new read', async ({ page }, info) => {
  const seen = await watch(page);
  // two runs that name their cases, stood in for: the newest is a part of the suite, so the whole one shows first
  const run = (ts: string, scope: string, slowest: object[], skips?: object) => ({ ts, run: `${ts}-x`, kind: 'run', scope, verdict: 'green', ms: 1000, sha: null, dirty: null, profile: null, red: [], red_more: 0, slowest, ...(skips ? { skips } : {}) });
  await page.route('**/api/testing/repo?*', async (route) => {
    const response = await route.fetch();
    const doc = (await response.json()) as { history: { runs: object[] } };
    doc.history.runs = [
      run('2026-12-24T10:00:00Z', 'partial', [{ id: 'TESTS/a_spec.lua::a::only this one', ms: 40 }]),
      run('2026-12-24T09:00:00Z', 'full', [{ id: 'TESTS/a_spec.lua::a::is slow', ms: 61_500 }, { id: 'TESTS/b_spec.lua::b::reads', ms: 900 }], { other: 7, 'no tmux here': 3, '<b>not</b> on Windows': 12 }),
    ];
    await route.fulfill({ response, json: doc });
  });
  await openPaired(page);
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  const slowest = page.getByRole('list', { name: 'Slowest cases' });
  const skips = page.getByRole('list', { name: 'Skipped or not applicable, by reason' });
  await expect(slowest.getByRole('listitem')).toHaveText([/^61\.5 s .*is slow$/, /^0\.9 s .*reads$/], ENGINE);
  // the text of a skip is text, the unnamed rest is last
  await expect(skips.getByRole('listitem')).toHaveText(['12 × <b>not</b> on Windows', '3 × no tmux here', '7 × other reasons']);
  await expectAccessible(page, 'the cases of a run');
  await info.attach('slowest', { body: await page.locator('section[aria-labelledby="history-heading"]').screenshot(), contentType: 'image/png' });
  await page.getByRole('combobox', { name: 'Run', exact: true }).selectOption({ index: 0 });
  await expect(slowest).toContainText('only this one');
  await expect(skips).toHaveCount(0);
  // the page reads the repository anew: the chosen run stays
  const again = page.waitForResponse('**/api/testing/repo?*', { timeout: ENGINE.timeout });
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Actions' }).click();
  await page.getByRole('menu', { name: 'Actions' }).getByRole('menuitem', { name: 'Read again' }).click();
  await again;
  await expect(slowest).toContainText('only this one');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the text of the engine in a box taller than it scrolls and takes the focus, ${scheme}`, async ({ page }) => {
    const seen = await watch(page);
    await page.emulateMedia({ colorScheme: scheme });
    // what the engine wrote, stood in for as more lines than the 20rem of a box hold
    const tall = (what: string): string => Array.from({ length: 60 }, (_, i) => `${what} line ${i + 1}`).join('\n');
    await page.route('**/api/testing/repo?*', async (route) => {
      const response = await route.fetch();
      const doc = (await response.json()) as { cases?: Record<string, unknown>[] };
      for (const c of doc.cases ?? []) {
        c['message'] = tall('message');
        if (c['expected'] !== null || c['actual'] !== null) {
          c['expected'] = tall('expected');
          c['actual'] = tall('actual');
        }
      }
      await route.fulfill({ response, json: doc });
    });
    await page.route('**/api/testing/finding?*', async (route) => {
      const response = await route.fetch();
      const doc = (await response.json()) as { findings?: Record<string, unknown>[] };
      for (const f of doc.findings ?? []) {
        f['excerpt'] = tall('excerpt');
        f['repro'] = tall('repro');
      }
      await route.fulfill({ response, json: doc });
    });
    await openPaired(page);
    await page.getByRole('button', { name: 'alpha.nvim' }).click();
    await expect(page.getByRole('heading', { name: 'Red cases' })).toBeVisible(ENGINE);
    await expect(page.locator('ul.findings > li').first()).toBeVisible(ENGINE);
    // the boxes by the label above them (the excerpt has none: the first box of a finding)
    const labelled = (name: string) => page.locator('main p.label').filter({ hasText: new RegExp(`^${name}$`) }).first().locator('xpath=following-sibling::pre[1]');
    const boxes: [string, Locator][] = [
      ['Message', labelled('Message')],
      ['Expected', labelled('Expected')],
      ['Actual', labelled('Actual')],
      ['Excerpt', page.locator('ul.findings > li pre').first()],
      ['Reproduce', labelled('Reproduce')],
    ];
    for (const [name, box] of boxes) {
      await expect(box, name).toBeVisible();
      expect(await box.evaluate((e) => e.scrollHeight > e.clientHeight), `${name} scrolls`).toBe(true);
    }
    // axe: a box that scrolls is reached by the keyboard (scrollable-region-focusable)
    await expectAccessible(page, `boxes of the engine's text that scroll, ${scheme}`);
    for (const [name, box] of boxes) {
      await expect(box, name).toHaveAttribute('aria-label', name);
      await box.focus();
      await expect(box, name).toBeFocused();
    }
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(seen.foreign).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });
}

test('hostile output of a test is shown as text: no markup runs, reordering characters are made visible', async ({ page }) => {
  const seen = await watch(page);
  await openPaired(page);
  await page.getByRole('button', { name: 'hostile.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'Red cases' })).toBeVisible(ENGINE);
  const detail = page.locator('main');
  await expect(detail).toContainText('<img src=x onerror=window.__xss=1>', ENGINE);
  await expect(detail).toContainText('<svg onload=window.__xss=3>');
  await expect(detail).toContainText('⟦U+202E⟧');
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  // No link is made of a text that is not a CI run.
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(page.locator('main img, main svg:not([aria-hidden])')).toHaveCount(0);
  // The findings carry the same output: as text too, and without a link made of it.
  await expect(page.locator('ul.findings > li').first()).toBeVisible(ENGINE);
  await expect(page.locator('ul.findings a')).toHaveCount(0);
  // Two cases of one name (one id twice) are both there, and the page did not stop over them.
  await expect(page.locator('ol.cases > li').filter({ hasText: '› twice' })).toHaveCount(2);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the palette opens a repository by its name and filters the red ones', async ({ page }, testInfo) => {
  const seen = await watch(page);
  await openPaired(page);
  await page.keyboard.press('Control+k');
  const box = page.getByRole('combobox');
  await expect(box).toBeVisible();
  await box.fill('alph');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible(ENGINE);
  await expect(page.getByRole('combobox')).toHaveCount(0);

  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('only red');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /All repositories/ }).click();
  await expect(page.getByLabel('Only red')).toBeChecked();
  // The status bar says which engine answers.
  await page.locator('[data-status="engine"] button').click();
  const about = page.getByRole('group', { name: 'Engine' });
  await expect(about).toContainText('testing.nvim', ENGINE);
  // And why the CI columns say "not asked": this hub is told not to ask (`ask_github`).
  await expect(about).toContainText('not asked, switched off');
  // And that a run of a task's sheets writes into no task here: this hub was given no vault of the tasks.
  await expect(about).toContainText('write into no task');
  await expectAccessible(page, 'what the hub says of its engine');
  await testInfo.attach('engine', { body: await page.screenshot(), contentType: 'image/png' });
  // The same in dark: the field is open and nothing has the focus that would be caught mid-change.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => (await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await testInfo.attach('engine-dark', { body: await page.screenshot(), contentType: 'image/png' });
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('Help opens the options at About: the build, its pins and the engine that answers', async ({ page }, testInfo) => {
  const seen = await watch(page);
  await openPaired(page);
  const help = page.getByRole('menubar').getByRole('menuitem', { name: 'Help' });
  // a chunk that does not come is said, and asking again opens the window
  await page.route(/\/assets\/Options-.*\.js$/, (route) => route.abort());
  await help.click();
  await page.getByRole('menuitem', { name: 'Versions', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'The options could not be loaded.' })).toBeVisible();
  await page.unroute(/\/assets\/Options-.*\.js$/);
  seen.errors.length = 0;

  await help.click();
  await page.getByRole('menuitem', { name: 'Versions', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Options' });
  await expect(dialog.getByRole('tab', { name: 'About' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog).toBeVisible(ENGINE);
  await expect(page.locator('.said')).toHaveText('', { timeout: 1_000 });
  // the engine that answers is a real one here, and the pin is the one of engine.lock
  const lock = readFileSync(new URL('../../engine.lock', import.meta.url), 'utf8');
  const pin = /^commit\s*=\s*([0-9a-f]{40})$/m.exec(lock)![1]!;
  const engine = dialog.locator('[data-group="engine-0"]');
  await expect(engine.locator('[data-row="pinned"] a')).toHaveAttribute('href', `https://github.com/WKDSteve/testing.nvim/commit/${pin}`);
  await expect(engine.locator('[data-row="runtime"]')).toContainText(/Neovim \d+\.\d+/);
  await expect(dialog.locator('[data-group="app"] [data-row="version"]')).toContainText(/\d+\.\d+\.\d+/);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect.poll(async () => (await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await testInfo.attach(`versions-${scheme}`, { body: await page.screenshot(), contentType: 'image/png' });
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // the keyboard is back at the menu it came from
  await expect(help).toBeFocused();
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the overview and a repository are accessible in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openPaired(page);
    await expectAccessible(page, `overview (${scheme})`);
    // The colours of the palette under the pointer and with the focus ring: axe reads the state the page is in.
    const repo = page.getByRole('button', { name: 'alpha.nvim' });
    await repo.hover();
    await expectAccessible(page, `overview, hover (${scheme})`);
    await repo.focus();
    await expectAccessible(page, `overview, focus (${scheme})`);
    await repo.click();
    await expect(page.getByRole('heading', { name: 'Red cases' })).toBeVisible(ENGINE);
    await expectAccessible(page, `repository (${scheme})`);
  });
}

test('a tab without a session asks for the pairing, and a pairing link brings the fleet', async ({ page }) => {
  const seen = await watch(page);
  await page.goto('/');
  await expect(page.getByRole('main').getByRole('status')).toContainText('not paired');
  const link = pairingLink(state().config);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  // The code left the address at once.
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(() => sessionStorage.getItem('testing-desktop.session'))).toMatch(/^[0-9a-f]+$/);
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the sign-out button ends the session of the tab: the page is unpaired and the token is dead', async ({ page, request }) => {
  await page.goto(pairingLink(state().config));
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  const token = await page.evaluate(() => sessionStorage.getItem('testing-desktop.session'));
  expect(token).toMatch(/^[0-9a-f]+$/);
  // the options stand over the page, they do not outlive it
  await page.getByRole('navigation', { name: 'Areas' }).getByRole('button', { name: 'Options' }).click();
  await expect(page.getByRole('dialog', { name: 'Options' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('main').getByRole('status')).toContainText('not paired');
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('testing-desktop.session'))).toBeNull();
  const dead = await request.get(`${origin()}/api/testing/fleet`, { headers: { Authorization: `Bearer ${token}` } });
  expect(dead.status()).toBe(401);
});

test('a used pairing link is refused and says so', async ({ page }) => {
  const link = pairingLink(state().config);
  const code = link.split('#pair=')[1] ?? '';
  // Spent before the page sees it.
  await fetch(`${origin()}/auth/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin() },
    body: JSON.stringify({ code }),
  });
  await page.goto(link);
  await expect(page.getByRole('main').getByRole('status')).toContainText('used already');
});
