import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { origin, pairingLink } from './hub';
import { chooseView } from './menu';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The tab Machines on the page of the real hub. The hub's answer of `machines` is stood in for here (`page.route`): what
// is tested is the page: what it shows for a list, for a stale one and for an engine that does not know the command yet,
// that the state is a word and not only a colour, that it reads well in both colour schemes and at the width of a phone,
// and that reading asks the hub and nothing else. What the hub asks of the engine is `tests/it/machines.rs`.
// With `W17_SHOTS=<folder>` the test writes a picture of each size there.

test.use({ locale: 'en-US' });

const API = '/api/testing/machines';
const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

const LIST = {
  schema: 1,
  kind: 'hub.machines',
  status: 'ok',
  stale: false,
  fetched: 1_798_052_400,
  machines: [
    {
      id: 'box1',
      label: 'box1',
      kind: 'ssh',
      state: 'online',
      capabilities: ['linux', 'rust'],
      slots: 1,
      wake: true,
      load: { cpu_percent: 78, mem_free_mb: 4100 },
      current: { what: 'ci commit', repo: 'tasks.nvim', sha: '4f2a91c0', since: '2026-12-23T18:58:00Z' },
      last: [
        { repo: 'x.nvim', sha: '0123abcd', verdict: 'CLEAN', at: '2026-12-23T18:50:00Z', duration_s: 164 },
        { repo: 'x.nvim', sha: '0123abce', verdict: 'REGRESSION', at: '2026-12-23T18:30:00Z', duration_s: 41 },
        { repo: 'y.nvim', sha: '99aa0011', verdict: 'KNOWN-RED', at: '2026-12-23T18:10:00Z', duration_s: 1210 },
      ],
      stats: { runs_7d: 12, busy_s_7d: 4200, green_7d: 11 },
    },
    { id: 'box2', label: 'box2', kind: 'ssh', state: 'asleep', wake: true, stats: { runs_7d: 0, busy_s_7d: 0, green_7d: 0 } },
    { id: 'box3', label: 'box3', kind: 'ssh', state: 'offline' },
  ],
};

async function watch(page: Page): Promise<{ errors: string[]; foreign: string[]; asked: string[] }> {
  const seen = { errors: [] as string[], foreign: [] as string[], asked: [] as string[] };
  page.on('console', (m) => {
    if (m.type() === 'error') seen.errors.push(m.text());
  });
  page.on('pageerror', (e) => seen.errors.push(e.message));
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.origin !== origin()) seen.foreign.push(r.url());
    if (url.pathname === API) seen.asked.push(`${r.method()} ${url.pathname}${url.search}`);
  });
  await watchViolations(page);
  return seen;
}

async function answer(page: Page, bodies: unknown[]): Promise<void> {
  await page.route((url) => url.pathname === API, async (route) => {
    if (route.request().headers()['authorization'] !== `Bearer ${token()}`) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unauthorized', message: 'no session' } }) });
    }
    const body = bodies.length > 1 ? bodies.shift() : bodies[0];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

async function open(page: Page): Promise<void> {
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await chooseView(page, 'Machines');
  await expect(page.getByRole('heading', { name: 'Machines', level: 1 })).toBeVisible();
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['W17_SHOTS'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test('the machines show their state as a word, what runs, the last results and the figures of seven days', async ({ page }) => {
  const seen = await watch(page);
  await answer(page, [LIST]);
  await open(page);
  const box1 = page.getByRole('article', { name: 'box1' });
  await expect(box1.getByText('online', { exact: true })).toBeVisible();
  await expect(box1.getByText('ci commit tasks.nvim 4f2a91c0')).toBeVisible();
  await expect(box1.getByText('processor 78 %')).toBeVisible();
  await expect(box1.getByText('CLEAN')).toBeVisible();
  await expect(box1.getByText('REGRESSION')).toBeVisible();
  await expect(box1.getByText('2 min 44 s', { exact: false })).toBeVisible();
  await expect(box1.getByText('1 h 10 min')).toBeVisible();
  await expect(box1.getByText('92%')).toBeVisible();
  await expect(page.getByRole('article', { name: 'box2' }).getByText('asleep')).toBeVisible();
  await expect(page.getByRole('article', { name: 'box2' }).getByText('wakes up when a run needs it')).toBeVisible();
  await expect(page.getByRole('article', { name: 'box3' }).getByText('not reachable')).toBeVisible();
  await expect(page.getByText('1 of 3 ready, 12 runs in 7 days')).toBeVisible();
  expect(seen.asked).toEqual(['GET /api/testing/machines?days=30']);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectAccessible(page, `the machines (${scheme})`);
    await shot(page, `machines-desktop-${scheme}`);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 375, height: 812 });
  await expectAccessible(page, 'the machines at the width of a phone');
  await shot(page, 'machines-phone');
});

test('a stale list is marked, and refreshing asks the hub again', async ({ page }) => {
  const seen = await watch(page);
  await answer(page, [LIST, { ...LIST, status: 'timeout', stale: true }]);
  await open(page);
  await expect(page.getByRole('article', { name: 'box1' })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('alert')).toContainText('did not answer in time');
  await expect(page.getByText(/This is the list from .*The latest read failed\./)).toBeVisible();
  // what was read stays on the page
  await expect(page.getByRole('article', { name: 'box1' })).toBeVisible();
  expect(seen.asked.length).toBe(2);
  expect(await violations(page)).toEqual([]);
});

test('an engine without the command is told in a sentence, not an empty page', async ({ page }) => {
  await answer(page, [{ schema: 1, kind: 'hub.machines', status: 'unsupported', stale: false, fetched: null, machines: [] }]);
  await open(page);
  await expect(page.getByRole('alert')).toContainText('does not know the command "testing machines" yet');
  await expect(page.getByRole('article')).toHaveCount(0);
  await expectAccessible(page, 'the machines of an engine without the command');
});

// What ran on the machines. All names and figures are made up; the list of the repositories is the one of the hub.
const TODAY = Date.UTC(2026, 11, 23);
const day = (back: number): string => new Date(TODAY - back * 86_400_000).toISOString().slice(0, 10);
const VERDICTS = (green: number, red: number, other: number) => ({ green, red, other });

/** A history of `days` days with a run count that goes up and down, about `size` a day; three days in between without a run. */
function history(days: number, size: number, repos: [string, number][], more: Record<string, unknown> = {}) {
  const list = Array.from({ length: days }, (_, i) => {
    if (i === 4 || i === 11 || i === 12) return null;
    const runs = Math.max(1, Math.round(size * (0.45 + 0.4 * Math.abs(Math.sin(i * 1.7)) + (i % 7 < 2 ? 0 : 0.3))));
    const red = i % 3 === 0 ? Math.round(runs / 5) : 0;
    const other = i % 5 === 1 && runs - red > 1 ? 1 : 0;
    return { day: day(i), runs, partial_runs: runs * 6, busy_s: runs * (190 + 25 * (i % 4)), verdicts: VERDICTS(runs - red - other, red, other) };
  }).filter((d) => d !== null);
  const sum = (key: 'runs' | 'partial_runs' | 'busy_s') => list.reduce((n, d) => n + d[key], 0);
  const v = (key: 'green' | 'red' | 'other') => list.reduce((n, d) => n + d.verdicts[key], 0);
  const totals = { runs: sum('runs'), partial_runs: sum('partial_runs'), busy_s: sum('busy_s'), verdicts: VERDICTS(v('green'), v('red'), v('other')) };
  return {
    since: '2026-11-02',
    totals,
    days: list,
    repos: repos.map(([repo, share]) => ({
      repo,
      runs: Math.round(totals.runs * share),
      busy_s: Math.round(totals.busy_s * share),
      verdicts: VERDICTS(Math.round(totals.verdicts.green * share), Math.round(totals.verdicts.red * share), 0),
      last: '2026-12-23T18:31:00Z',
    })),
    sources: [{ what: 'here', state: 'read', at: '2026-12-23T19:00:00Z' }],
    gaps: ['other-accounts', 'a-word-of-tomorrow'],
    ...more,
  };
}

const board = (days: number) => ({
  schema: 1,
  kind: 'hub.machines',
  status: 'ok',
  stale: false,
  fetched: 1_798_052_400,
  days,
  tz: '+00:00',
  machines: [
    {
      id: 'bench',
      label: 'Workshop PC',
      kind: 'local',
      state: 'online',
      slots: 2,
      load: { cpu_percent: 78, mem_free_mb: 4100 },
      current: { what: 'ci commit', repo: 'alpha.nvim', sha: '4f2a91c0', since: '2026-12-23T18:58:00Z' },
      history: history(days, 14, [['alpha.nvim', 0.5], ['beta.nvim', 0.3], ['garden.nvim', 0.2]]),
    },
    { id: 'tower', label: 'Old tower', kind: 'ssh', state: 'online', slots: 1, wake: true, history: history(days, 8, [['alpha.nvim', 1]]) },
    { id: 'pi', label: 'Small Pi', kind: 'ssh', state: 'asleep', wake: true, history: { totals: { runs: 0 }, days: [], repos: [], sources: [{ what: 'machine', state: 'never' }], gaps: [] } },
    {
      id: 'laptop',
      label: 'Laptop',
      kind: 'ssh',
      state: 'offline',
      current: { what: 'ci' },
      history: history(days, 3, [['beta.nvim', 1]], { sources: [{ what: 'machine', state: 'kept', at: '2026-12-22T21:40:00Z' }] }),
    },
  ],
  former: [{ id: 'cellar', label: 'cellar', state: 'unknown', history: history(days, 1, [['garden.nvim', 1]]) }],
  unknown: { totals: { runs: 3, busy_s: 400, verdicts: VERDICTS(3, 0, 0) }, days: [], repos: [], sources: [], gaps: [] },
});

const run = (n: number, more: Record<string, unknown> = {}) => ({
  machine: 'bench',
  at: new Date(1_798_052_400_000 - n * 47 * 60_000).toISOString(),
  kind: ['ci-commit', 'suite', 'ci-commit-quick', 'ci'][n % 4],
  repo: ['alpha.nvim', 'beta.nvim', 'garden.nvim'][n % 3],
  sha: `${n}f2a91c0d4e5`.slice(0, 12),
  verdict: ['clean', 'green', 'regression', 'infra'][n % 4],
  duration_s: 41 + n * 57,
  ...(n === 1 ? { started_from: 'laptop' } : {}),
  ...more,
});

/** The hub's two routes, answered here; what the page asked is kept in order. */
async function pool(page: Page, more: (asked: string) => unknown = () => undefined): Promise<string[]> {
  const asked: string[] = [];
  await page.route((url) => url.pathname.startsWith(API), async (route) => {
    const url = new URL(route.request().url());
    const what = `${url.pathname.slice(API.length)}${url.search}`;
    asked.push(what);
    const own = more(what);
    const q = url.searchParams;
    const body =
      own ??
      (url.pathname === API
        ? board(Number(q.get('days')))
        : q.get('cursor')
          ? { kind: 'hub.machine-runs', status: 'ok', runs: [run(6), run(7)], next: null }
          : {
              kind: 'hub.machine-runs',
              status: 'ok',
              runs: (q.get('day') ? [0, 1] : [0, 1, 2, 3, 4, 5]).map((n) => run(n, { machine: q.get('machine') ?? (n % 2 ? 'tower' : 'bench'), ...(q.get('repo') ? { repo: q.get('repo') } : {}) })),
              next: q.get('day') ? null : '6-a',
            });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return asked;
}

async function everyWay(page: Page, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectAccessible(page, `${name} (${scheme})`);
    await shot(page, `${name}-${scheme}`);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 375, height: 812 });
  await expectAccessible(page, `${name} at the width of a phone`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: nothing sticks out`).toBe(true);
  await shot(page, `${name}-phone`);
}

test('the overview says what every machine did, and asks the machines only on the button', async ({ page }) => {
  const seen = await watch(page);
  const asked = await pool(page);
  await open(page);
  const bench = page.getByRole('article', { name: 'Workshop PC' });
  await expect(bench.getByText('busy', { exact: true })).toBeVisible();
  await expect(bench.getByText('alpha.nvim')).toBeVisible();
  await expect(page.getByRole('article', { name: 'Old tower' }).getByText('free', { exact: true })).toBeVisible();
  const pi = page.getByRole('article', { name: 'Small Pi' });
  await expect(pi.getByText('No run on this machine is known yet.')).toBeVisible();
  await expect(pi.getByText('its own runs were never read')).toBeVisible();
  // one that does not answer: what it runs is not known, and its figures say from when they are
  const laptop = page.getByRole('article', { name: 'Laptop' });
  await expect(laptop.getByText('What runs there now is not known.')).toBeVisible();
  await expect(laptop.getByText(/its own runs as of/)).toBeVisible();
  await expect(page.getByText(/^Read at /)).toBeVisible();
  await expect(page.getByRole('button', { name: 'cellar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'unknown machine' })).toBeVisible();
  expect(asked).toEqual(['?days=30']);
  await page.getByRole('radio', { name: '7 days' }).check();
  await expect(page.getByText('Runs in 7 days')).toBeVisible();
  await page.getByRole('radio', { name: 'Today' }).check();
  await expect(page.getByText('Runs today')).toBeVisible();
  await page.getByRole('radio', { name: '30 days' }).check();
  await expect(page.getByText('Runs in 30 days')).toBeVisible();
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect.poll(() => asked).toEqual(['?days=30', '?days=7', '?days=1', '?days=30', '?days=30&refresh=1']);
  await everyWay(page, 'machines-overview');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the page of a machine: a day narrows the runs, the keyboard goes from day to day, a run leads to its commit and repository', async ({ page }) => {
  const asked = await pool(page);
  await open(page);
  await page.getByRole('button', { name: 'Workshop PC' }).click();
  await expect(page.getByRole('heading', { name: 'Workshop PC', level: 1 })).toBeFocused();
  await expect(page.getByText('processor 78 %')).toBeVisible();
  await expect(page.getByText('Not included: runs of other user accounts on that computer.')).toBeVisible();
  const runs = page.getByRole('region', { name: 'Latest runs' });
  await expect(runs.getByRole('row')).toHaveCount(7);
  await expect(runs.getByText('commit, full').first()).toBeVisible();
  await runs.getByRole('button', { name: 'More runs' }).click();
  await expect(runs.getByRole('row')).toHaveCount(9);
  await expect(runs.getByRole('button', { name: 'More runs' })).toHaveCount(0);
  // with the colours of the system the bars and the chosen period can still be told
  await page.emulateMedia({ forcedColors: 'active' });
  const colour = (selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await colour('.bars .green')).not.toBe(await colour('.card'));
  expect(await colour('fieldset label:has(:checked)')).not.toBe(await colour('fieldset label:not(:has(:checked))'));
  await shot(page, 'machines-one-forced');
  await page.emulateMedia({ forcedColors: null });
  await everyWay(page, 'machines-one');
  await page.setViewportSize({ width: 1280, height: 720 });

  // the days: one stop of the Tab key, the arrows from one with a run to the next
  const days = page.getByRole('group', { name: 'Day by day' }).getByRole('button');
  await expect(days).toHaveCount(30);
  await days.last().focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await expect(days.nth(24)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Runs on Dec 18, 2026' })).toBeVisible();
  await expect(days.nth(24)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('combobox', { name: /^Repository/ }).selectOption('beta.nvim');
  await expect.poll(() => asked.at(-1)).toBe('/runs?machine=bench&repo=beta.nvim&day=2026-12-18');
  await shot(page, 'machines-day');
  await page.getByRole('button', { name: 'All days' }).click();
  await expect.poll(() => asked.at(-1)).toBe('/runs?machine=bench&repo=beta.nvim');
  await page.getByRole('radio', { name: 'Time' }).check();
  await page.getByText('As a table').click();
  await expect(page.getByRole('rowheader', { name: 'Dec 23, 2026' })).toBeVisible();

  // back: the focus is where it was
  await page.getByRole('button', { name: 'All machines' }).click();
  await expect(page.getByRole('button', { name: 'Workshop PC' })).toBeFocused();
  // a run leads to the page of its repository
  await page.getByRole('button', { name: 'Workshop PC' }).click();
  await page.getByRole('region', { name: 'Latest runs' }).getByRole('button', { name: 'alpha.nvim' }).first().click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim', level: 1 })).toBeVisible();
});

test('the page of a repository says on which machines it ran and leads to them', async ({ page }) => {
  test.setTimeout(ENGINE_TEST_TIMEOUT);
  const asked = await pool(page);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  // the page of the repository is read by the real engine
  await expect(page.getByRole('heading', { name: 'Ran on' })).toBeVisible(ENGINE);
  await expect.poll(() => asked).toEqual(['?days=30', '/runs?repo=alpha.nvim']);
  await page.getByRole('combobox', { name: /^Machine/ }).selectOption('Old tower');
  await expect.poll(() => asked.at(-1)).toBe('/runs?machine=tower&repo=alpha.nvim');
  await expect(page.getByRole('rowheader', { name: 'Old tower' })).toHaveCount(6);
  await everyWay(page, 'machines-repo');
  await page.getByRole('button', { name: 'Old tower' }).first().click();
  await expect(page.getByRole('heading', { name: 'Old tower', level: 1 })).toBeVisible();
});

test('runs that cannot be read are said in a sentence, and the figures stay', async ({ page }) => {
  await pool(page, (asked) => (asked.startsWith('/runs') ? { kind: 'hub.machine-runs', status: 'timeout', runs: [], next: null } : undefined));
  await open(page);
  await page.getByRole('button', { name: 'Workshop PC' }).click();
  await expect(page.getByRole('alert')).toContainText('The runs did not come in time.');
  await expect(page.getByRole('heading', { name: 'Day by day' })).toBeVisible();
});

test('a machine without a run and one that left the list each say so in a sentence', async ({ page }) => {
  await pool(page, (asked) => (asked.startsWith('/runs') ? { kind: 'hub.machine-runs', status: 'ok', runs: [], next: null } : undefined));
  await open(page);
  await page.getByRole('button', { name: 'Small Pi' }).click();
  await expect(page.getByText('No run on this machine is known yet.')).toBeVisible();
  await page.getByRole('button', { name: 'All machines' }).click();
  await page.getByRole('button', { name: 'cellar' }).click();
  await expect(page.getByText('This machine is no longer in the list.')).toBeVisible();
});

test('a link of another app opens the page of the machine it names, and says when there is none', async ({ page }) => {
  const seen = await watch(page);
  await pool(page);
  const { config } = JSON.parse(readFileSync(STATE, 'utf8')) as { config: string };
  await page.goto(`${pairingLink(config)}&machine=BENCH`);
  // the name of the link is the one of the computer; the page shows the name it was given
  await expect(page.getByRole('heading', { level: 1, name: 'Workshop PC' })).toBeVisible(ENGINE);
  await expect.poll(() => new URL(page.url()).hash, 'the code and the name leave the address, the view is in it').toBe('#view=machines');
  // a link pasted into the open tab changes only the fragment
  await page.evaluate(() => (location.hash = 'machine=attic'));
  const missing = page.getByRole('alert').filter({ hasText: 'A link asks for the machine attic.' });
  await expect(missing).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Machines' })).toBeVisible();
  await everyWay(page, 'machine-missing');
  await page.getByRole('button', { name: 'cellar' }).click();
  await expect(missing).toHaveCount(0);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
