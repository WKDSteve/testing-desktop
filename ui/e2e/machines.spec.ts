import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { origin } from './hub';
import { chooseView } from './menu';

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
  await page.route(`**${API}`, async (route) => {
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
  expect(seen.asked).toEqual(['GET /api/testing/machines']);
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
