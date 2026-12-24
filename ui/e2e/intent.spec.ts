import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { origin } from './hub';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// "Make a task" at a finding of a red run, against the real hub and the real engine: the page makes an intent
// `wkd-intent/1` (`tasks.new`) of the finding as the engine wrote it and puts it on the clipboard for tasks-desktop
// ("Paste an intent"). It sends nothing and writes nothing; what the document holds is src/lib/intent.ts (unit tests
// against the golden example of appkit). Here: the button, what the page says after it, a clipboard that refuses,
// tasks-desktop that is there, that is missing, and a finding a task names already. The hub of the tests finds no
// tasks-desktop (its family folder is empty, e2e/hub.ts); the other answers of the hub are stood in for.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

declare global {
  interface Window {
    __copied: string[];
  }
}

/** What the hub says for a hand-over, stood in for; `real` leaves the answer of the hub of the tests. */
type Hub = 'real' | { tasks_app: { installed: boolean; running: boolean } | null; rules_app?: { installed: boolean; running: boolean } | null; links: Record<string, { id: string; status: string }[]> | null };

/** The findings of alpha.nvim on the hub's page, the clipboard written into a list (the test may not read it) or refused. */
async function findings(page: Page, clipboard: 'take' | 'refuse', hub: Hub, opened = 'intent'): Promise<{ errors: string[]; asked: string[] }> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  // every request of the page that is no read, with its body
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET') asked.push(`${r.method()} ${new URL(r.url()).pathname} ${r.postData() ?? ''}`);
  });
  if (hub !== 'real') {
    await page.route('**/api/testing/handover?*', (route) => route.fulfill({ json: { ...hub, why: null } }));
    // never the hub itself: it would look for a real tasks-desktop
    await page.route('**/api/testing/handover/open', (route) => route.fulfill({ json: { opened } }));
  }
  await watchViolations(page);
  await page.addInitScript(
    ([t, how]) => {
      sessionStorage.setItem('testing-desktop.session', t);
      window.__copied = [];
      Object.defineProperty(navigator.clipboard, 'writeText', {
        value: (text: string) => (how === 'take' ? (window.__copied.push(text), Promise.resolve()) : Promise.reject(new DOMException('no', 'NotAllowedError'))),
      });
    },
    [token(), clipboard] as const,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.locator('ul.findings > li').first()).toBeVisible(ENGINE);
  return { errors, asked };
}

const OPEN = 'POST /api/testing/handover/open';

test('a finding of a red run is handed to tasks-desktop as an intent on the clipboard', async ({ page }) => {
  // a hub that knows no tasks-desktop, as the web variant and a phone have none: the page only copies
  const { errors, asked } = await findings(page, 'take', { tasks_app: null, links: null });
  const first = page.locator('ul.findings > li').first();
  const title = (await first.locator('.case-head strong').innerText()).trim();
  const said = first.getByRole('status');
  await expect(said).toBeEmpty();
  // by the keyboard: the button is reached and pressed like any other, and says beforehand what it replaces
  const button = first.getByRole('button', { name: 'Make a task…' });
  await expect(button).toHaveAccessibleDescription('Replaces what is on the clipboard.');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(said).toContainText('Copied.');
  await expect(said).toContainText('press Ctrl+V');
  // the button stays: a second press copies again
  await expect(button).toBeEnabled();
  const copied = await page.evaluate(() => window.__copied);
  expect(copied).toHaveLength(1);
  const intent = JSON.parse(copied[0] ?? '') as { schema: string; action: string; mode: string; target: null; source: Record<string, string>; finding: Record<string, unknown> };
  expect(intent).toMatchObject({ schema: 'wkd-intent/1', action: 'tasks.new', mode: 'form', target: null });
  // the finding of that row, whole: what the form of the task is filled from
  expect(intent.finding['schema']).toBe('testing-finding/1');
  expect(intent.finding['title']).toBe(title);
  expect(intent.finding['repo']).toBe('alpha.nvim');
  expect(intent.finding['area']).toBe('alpha.nvim');
  expect(intent.source).toEqual({ app: 'testing', finding: intent.finding['fp'] });
  for (const field of ['class', 'excerpt', 'repro', 'run', 'sha', 'where']) expect(intent.finding, field).toHaveProperty(field);
  // no folder of this machine leaves with it
  expect(copied[0]).not.toMatch(/[A-Za-z]:[\\/]|\/home\/|\/Users\/|\/tmp\//);
  // the sentence belongs to that finding alone
  await expect(page.locator('ul.findings > li').getByRole('status').filter({ hasText: 'Copied.' })).toHaveCount(1);
  // nothing was sent anywhere
  expect(asked).toEqual([]);
  await expectAccessible(page, 'a finding handed over');
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('with tasks-desktop on the machine the hub opens it at "Paste an intent", and the intent itself stays on the clipboard', async ({ page }) => {
  const { errors, asked } = await findings(page, 'take', { tasks_app: { installed: true, running: false }, links: {} });
  const first = page.locator('ul.findings > li').first();
  await first.getByRole('button', { name: 'Make a task…' }).click();
  await expect(first.getByRole('status')).toContainText('tasks-desktop opens at “Paste an intent”: press Ctrl+V there');
  // one request, and it names nothing: no finding, no text, no program
  expect(asked).toEqual([`${OPEN} {}`]);
  expect(await page.evaluate(() => window.__copied)).toHaveLength(1);
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('an older tasks-desktop is opened at its page, and the page says where to go there', async ({ page }) => {
  await findings(page, 'take', { tasks_app: { installed: true, running: true }, links: {} }, 'page');
  const first = page.locator('ul.findings > li').first();
  await first.getByRole('button', { name: 'Make a task…' }).click();
  await expect(first.getByRole('status')).toContainText('choose Work › Paste an intent ... there and press Ctrl+V');
});

test('without tasks-desktop on the machine the page says so and what to do, and starts nothing', async ({ page }) => {
  // the real hub of the tests: its family folder holds no tasks-desktop, and it was given no vault
  const { errors, asked } = await findings(page, 'take', 'real');
  const first = page.locator('ul.findings > li').first();
  await first.getByRole('button', { name: 'Make a task…' }).click();
  const said = first.getByRole('status');
  await expect(said).toContainText('tasks-desktop is not installed on this machine');
  await expect(said).toContainText('Install it, or paste the intent in the web variant');
  // still copied, and nothing asked of the hub
  expect(await page.evaluate(() => window.__copied)).toHaveLength(1);
  expect(asked).toEqual([]);
  await expectAccessible(page, 'tasks-desktop is missing');
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('a finding a task names already shows the task and offers no second one', async ({ page }) => {
  // the fingerprint of the finding is read from the hub, then the hub is stood in for with a task that names it
  const headers = { Authorization: `Bearer ${token()}` };
  const fleet = (await (await page.request.get(`${origin()}/api/testing/fleet`, { headers })).json()) as { repos: { key: string; name: string }[] };
  const key = fleet.repos.find((r) => r.name === 'alpha.nvim')?.key ?? '';
  const doc = (await (await page.request.get(`${origin()}/api/testing/finding?key=${key}`, { headers })).json()) as { findings: { fp: string }[] };
  const fp = doc.findings[0]?.fp ?? '';
  expect(fp).toMatch(/^[0-9a-f]{8,}$/);
  const links = { [fp]: [{ id: 'alpha.nvim/fix-adds', status: 'open' }, { id: '../../escape', status: 'open' }] };
  const { errors, asked } = await findings(page, 'take', { tasks_app: { installed: true, running: true }, links }, 'task');
  const first = page.locator('ul.findings > li').first();
  const open = first.getByRole('button', { name: 'Open alpha.nvim/fix-adds', exact: true });
  await expect(open).toBeVisible();
  // with the state of the task beside it
  await expect(first.locator('.hand')).toContainText('(open)');
  // no second task is offered, and what is no id of a task is not shown
  await expect(first.getByRole('button', { name: 'Make a task…' })).toHaveCount(0);
  await expect(first.getByText('escape')).toHaveCount(0);
  await open.click();
  await expect(first.getByRole('status')).toContainText('tasks-desktop opens at alpha.nvim/fix-adds.');
  expect(asked).toEqual([`${OPEN} {"task":"alpha.nvim/fix-adds"}`]);
  expect(await page.evaluate(() => window.__copied)).toHaveLength(0);
  await expectAccessible(page, 'a finding with its task');
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('a clipboard that refuses leaves the intent on the page to be copied by hand', async ({ page }) => {
  // dark here, light above: the button and the box are held to their contrast in both
  await page.emulateMedia({ colorScheme: 'dark' });
  const { errors, asked } = await findings(page, 'refuse', { tasks_app: { installed: true, running: true }, links: {} });
  const first = page.locator('ul.findings > li').first();
  await first.getByRole('button', { name: 'Make a task…' }).click();
  await expect(first.getByRole('status')).toContainText('refused the clipboard');
  const text = first.getByLabel('The intent for tasks-desktop');
  await expect(text).toBeVisible();
  expect(JSON.parse(await text.innerText())).toMatchObject({ schema: 'wkd-intent/1', action: 'tasks.new' });
  // the box scrolls: the keyboard reaches it
  await expect(text).toHaveAttribute('tabindex', '0');
  // nothing to paste, so tasks-desktop is not opened
  expect(asked).toEqual([]);
  await expectAccessible(page, 'the intent shown for a clipboard that refuses');
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

// The rule a finding names (second case): rules-desktop shows it. The finding of the fixture names no rule, so the
// answer of the hub gets one; the hub's side of `handover/open` is tests/it/launch.rs.
async function withRule(page: Page, rule: string): Promise<void> {
  await page.route('**/api/testing/finding?*', async (route) => {
    const response = await route.fetch();
    const doc = (await response.json()) as { findings: { rule: string | null }[] };
    for (const finding of doc.findings) finding.rule = rule;
    await route.fulfill({ response, json: doc });
  });
}

test('the rule of a finding opens in rules-desktop, by an id in the form of a rule id only', async ({ page }) => {
  await withRule(page, 'LUA-01');
  const { errors, asked } = await findings(page, 'take', { tasks_app: null, rules_app: { installed: true, running: false }, links: null }, 'rule');
  const first = page.locator('ul.findings > li').first();
  const open = first.getByRole('button', { name: 'Open rule LUA-01', exact: true });
  await expect(open).toBeVisible();
  await expectAccessible(page, 'a finding with its rule');
  await open.click();
  await expect(first.getByRole('status').filter({ hasText: 'rules-desktop' })).toHaveText('rules-desktop opens at LUA-01.');
  expect(asked).toEqual([`${OPEN} {"rule":"LUA-01"}`]);
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('a check that is no rule stays text, and so does a rule on a hub that knows no rules-desktop', async ({ page }) => {
  await withRule(page, 'luacheck');
  const { asked } = await findings(page, 'take', { tasks_app: null, rules_app: { installed: true, running: true }, links: null });
  const first = page.locator('ul.findings > li').first();
  await expect(first).toContainText('Rule: luacheck');
  await expect(first.getByRole('button', { name: /Open rule/ })).toHaveCount(0);
  expect(asked).toEqual([]);
});

test('without rules-desktop on the machine the page says so at the rule', async ({ page }) => {
  await withRule(page, 'NEW-48');
  const { asked } = await findings(page, 'take', 'real');
  const first = page.locator('ul.findings > li').first();
  // the hub of the tests has an empty family folder: it knows the way and finds nothing
  await first.getByRole('button', { name: 'Open rule NEW-48', exact: true }).click();
  await expect(first.getByRole('status').filter({ hasText: 'rules-desktop' })).toContainText('rules-desktop is not installed on this machine');
  expect(asked).toEqual([`${OPEN} {"rule":"NEW-48"}`]);
});
