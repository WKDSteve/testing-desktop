import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The functions that ran and that no spec names, on the page of a repository of the real hub. The hub's answers of
// `usage` and `usage/finding` are stood in for here (`page.route`): what is tested is the page. What the hub asks of the
// engine is `tests/it/usage.rs`. With `W17_SHOTS=<folder>` the test writes a picture of each size there.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

declare global {
  interface Window {
    __copied: string[];
  }
}

const keys = { no_module: 1, not_in_source: 0, ambiguous: 1, calls_not_placed: 7 };
const of = (name: string, named_by: string, desktop: [number, number], laptop?: [number, number]) => ({
  id: `app.core#${name}`,
  file: 'lua/app/core.lua',
  line: 41,
  name,
  named_by,
  runs: [
    { machine: 'DESKTOP', calls: desktop[0], per_session: desktop[1] },
    ...(laptop ? [{ machine: 'LAPTOP', calls: laptop[0], per_session: laptop[1] }] : []),
  ],
});
const COUNTS = {
  schema: 1,
  kind: 'hub.usage',
  status: 'ok',
  usage: {
    machines: [
      { name: 'DESKTOP', from: '2026-12-01', to: '2026-12-20', sessions: 40, keys },
      { name: 'LAPTOP', from: '2026-11-17', to: '2026-12-17', sessions: 25, keys: {} },
    ],
    unread: ['OLDBOX'],
    omitted: { none: 3, name: 0 },
    functions: [
      of('M.read', 'none', [1200, 30], [310, 12.4]),
      of('open', 'name', [90, 2.25]),
      ...Array.from({ length: 24 }, (_, i) => of(`M.part_${i}`, 'none', [3, 0.004])),
      of('M.close', 'none', [0, 0]),
    ],
  },
};
const FINDING = { schema: 'testing-finding/1', kind: 'usage', fp: '0131da64ae656bac', title: 'M.read: no spec names it', class: 'public', repo: 'alpha.nvim', excerpt: 'DESKTOP: 1200 calls in 40 sessions', where: { file: 'lua/app/core.lua', line: 41 } };

const section = (page: Page) => page.getByRole('region', { name: 'Used often, named by no spec' });

async function open(page: Page, answer: unknown, finding: unknown = null): Promise<{ errors: string[]; posted: string[] }> {
  const seen = { errors: [] as string[], posted: [] as string[] };
  page.on('console', (m) => {
    if (m.type() === 'error') seen.errors.push(m.text());
  });
  page.on('pageerror', (e) => seen.errors.push(e.message));
  await page.route('**/api/testing/usage?*', (route) => route.fulfill({ json: answer }));
  await page.route('**/api/testing/usage/finding', (route) => {
    seen.posted.push(route.request().postData() ?? '');
    return route.fulfill({ json: finding });
  });
  // never the hub itself: it would look for a real tasks-desktop
  await page.route('**/api/testing/handover?*', (route) => route.fulfill({ json: { tasks_app: null, links: null, why: null } }));
  await watchViolations(page);
  await page.addInitScript((t) => {
    sessionStorage.setItem('testing-desktop.session', t);
    window.__copied = [];
    Object.defineProperty(navigator.clipboard, 'writeText', { value: (text: string) => (window.__copied.push(text), Promise.resolve()) });
  }, token());
  const answered = page.waitForResponse('**/api/testing/usage?*');
  await page.goto('/');
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.locator('ul.findings > li').first()).toBeVisible(ENGINE);
  await answered;
  return seen;
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['W17_SHOTS'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test('each number stands at its machine and its time, and what did not run is told apart from what was not watched', async ({ page }) => {
  const seen = await open(page, COUNTS);
  const table = section(page).getByRole('table');
  await expect(table.getByRole('columnheader', { name: 'DESKTOP' })).toContainText('Dec 1, 2026 to Dec 20, 2026, sessions: 40');
  await expect(table.getByRole('columnheader', { name: 'LAPTOP' })).toContainText('sessions: 25');
  const rows = table.locator('tbody').getByRole('row');
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText('lua/app/core.lua:41');
  await expect(rows.first().getByRole('cell').first()).toContainText('30 per session 1,200×');
  await expect(rows.nth(1).getByRole('cell').first()).toContainText('< 0.01 per session');
  await expect(rows.nth(1).getByRole('cell').nth(1)).toContainText('not watched');
  await expect(page.getByText('DESKTOP: no function was found for 2 of the counted names (calls behind them: 7).')).toBeVisible();
  await expect(page.getByText('The counts of OLDBOX could not be read.')).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectAccessible(page, `the functions that ran (${scheme})`);
    await shot(page, `usage-${scheme}`);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 375, height: 812 });
  await expectAccessible(page, 'the functions that ran, narrow');
  await shot(page, 'usage-narrow');
  await page.setViewportSize({ width: 1280, height: 800 });

  // the rest by the keyboard: it goes on at the first new row
  await page.getByRole('button', { name: 'Show 10 more' }).press('Enter');
  await expect(rows.nth(10).getByRole('button')).toBeFocused();
  await page.getByRole('button', { name: 'Show 6 more' }).press('Enter');
  await expect(rows).toHaveCount(26);
  await expect(rows.nth(20).getByRole('button')).toBeFocused();
  await expect(rows.last()).toContainText('not in this time');
  await expect(page.getByText('Not listed here: 3, all used less.')).toBeVisible();

  // the strict list has the functions whose name alone a spec uses, in the order of the engine
  await expect(table.getByText('a spec uses the name only')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Also functions whose name a spec uses' }).check();
  await expect(rows.nth(1)).toContainText('a spec uses the name only');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a row becomes the intent of a task, made of the finding of the engine', async ({ page }) => {
  const seen = await open(page, COUNTS, { schema: 1, kind: 'hub.usage-finding', status: 'ok', finding: FINDING });
  const row = section(page).locator('tbody').getByRole('row').first();
  await row.getByRole('button', { name: 'Make a task… M.read' }).click();
  await expect(row.getByRole('status')).toContainText('Copied.');
  expect(seen.posted.map((b) => (JSON.parse(b) as { id: string }).id)).toEqual(['app.core#M.read']);
  const copied = await page.evaluate(() => window.__copied);
  expect(copied).toHaveLength(1);
  expect(JSON.parse(copied[0] ?? '')).toMatchObject({ schema: 'wkd-intent/1', action: 'tasks.new', source: { app: 'testing', finding: FINDING.fp }, finding: FINDING });
});

test('a function the engine hands no finding of says so, and nothing is copied', async ({ page }) => {
  await open(page, COUNTS, { schema: 1, kind: 'hub.usage-finding', status: 'refused', finding: null });
  const row = section(page).locator('tbody').getByRole('row').first();
  await row.getByRole('button', { name: 'Make a task…' }).click();
  await expect(row.getByRole('status')).toContainText('hands no finding of this function over');
  expect(await page.evaluate(() => window.__copied)).toEqual([]);
});

for (const status of ['no_data', 'unsupported', 'failed']) {
  test(`without counts (${status}) there is no such section and no word about it`, async ({ page }) => {
    const seen = await open(page, { schema: 1, kind: 'hub.usage', status, usage: null });
    await expect(page.getByText('Used often, named by no spec')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  });
}
