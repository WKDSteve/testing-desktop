import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { focusOutside } from './focus';
import { STATE } from './global';
import { origin, pairingLink } from './hub';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// A run another app asks for with a link (`testing-desktop open --run <key> [--file <file>]`, from hub-desktop),
// against the real hub and the real engine (e2e/hub.ts): the page names the run in a question and starts nothing
// until the person confirms; then the run goes through the same route as the button of the repository. A key the
// fleet does not know, or a file part the hub would refuse, asks nothing and starts nothing.

test.use({ locale: 'en-US' });

test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const state = (): { token: string; config: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; config: string };

async function watch(page: Page): Promise<{ errors: string[]; foreign: string[]; starts: string[] }> {
  const errors: string[] = [];
  const foreign: string[] = [];
  const starts: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== origin()) foreign.push(r.url());
    if (r.method() === 'POST' && new URL(r.url()).pathname.startsWith('/api/testing/run/')) starts.push(`${new URL(r.url()).pathname} ${r.postData() ?? ''}`);
  });
  await watchViolations(page);
  return { errors, foreign, starts };
}

/** The real key of alpha.nvim, asked of the hub with the test's own session. */
async function alphaKey(page: Page): Promise<string> {
  const r = await page.request.get(`${origin()}/api/testing/fleet`, {
    headers: { Authorization: `Bearer ${state().token}` },
  });
  expect(r.status()).toBe(200);
  const doc = (await r.json()) as { repos: { name: string; key: string }[] };
  const key = doc.repos.find((repo) => repo.name === 'alpha.nvim')?.key;
  expect(key).toBeTruthy();
  return key ?? '';
}

async function withSession(page: Page): Promise<void> {
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
}

test('a link pairs the tab, asks whether to run the spec files it names, and runs them only on the click', async ({ page }, testInfo) => {
  const seen = await watch(page);
  const key = await alphaKey(page);
  // the link as `open --run <key> --file alpha` opens it: the pairing code first, the run after it
  await page.goto(`${pairingLink(state().config)}&run=${key}&file=alpha`);
  const question = page.getByRole('alertdialog', { name: 'Start a run?', description: /^A link asks to run / });
  await expect(question).toBeVisible(ENGINE);
  await expect(question).toContainText('A link asks to run the spec files of alpha.nvim whose name holds "alpha".');
  // the code and the run left the address; nothing was started by the link
  await expect.poll(() => new URL(page.url()).hash).toBe('');
  // and the history: the entry of the link was replaced, not followed by one (the blank tab, then the page)
  expect(await page.evaluate(() => history.length)).toBe(2);
  expect(seen.starts).toEqual([]);
  // the safe answer has the focus
  await expect(page.getByRole('button', { name: 'Do not start' })).toBeFocused();
  expect(await focusOutside(page, 'dialog[open]')).toEqual([]);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `run offer (${colorScheme})`);
    await testInfo.attach(`run-offer-${colorScheme}`, { body: await page.screenshot(), contentType: 'image/png' });
  }
  await page.emulateMedia({ colorScheme: 'light' });

  const started = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/testing/run/start', ENGINE);
  await page.getByRole('button', { name: 'Start the run' }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible(ENGINE);
  // the start goes out at once, not after the reads of the repository; the hub takes it
  expect((await started).status()).toBe(202);
  expect(seen.starts).toEqual([`/api/testing/run/start ${JSON.stringify({ key, file: 'alpha' })}`]);
  // the spec of alpha.nvim is red: the run says so, as after the button of the repository
  await expect(page.getByText(/Last run, the spec files with .alpha.: red\./)).toBeVisible(ENGINE);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a run a link asks for is dropped with "Do not start" and with Esc, and nothing runs', async ({ page }) => {
  const seen = await watch(page);
  const key = await alphaKey(page);
  await withSession(page);
  await page.goto(`/#run=${key}`);
  const question = page.getByRole('alertdialog', { name: 'Start a run?', description: /^A link asks to run / });
  await expect(question).toContainText('A link asks to run the suite of alpha.nvim.', ENGINE);
  await page.getByRole('button', { name: 'Do not start' }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();

  // a link pasted into the open tab asks again; Esc drops it too
  await page.evaluate((k) => (window.location.hash = `run=${k}&file=alpha`), key);
  await expect(question).toContainText('whose name holds "alpha"');
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  // the entry the link made is the one the page replaced: back and forth, no run is in the history either
  await expect.poll(() => new URL(page.url()).hash).toBe('');
  await page.goBack();
  expect(page.url()).not.toMatch(/run=|file=|pair=/);
  await page.goForward();
  expect(page.url()).not.toMatch(/run=|file=|pair=/);
  await expect(question).toHaveCount(0);
  expect(seen.starts).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a link with a key the fleet does not know, or a file part the hub would refuse, asks nothing and starts nothing', async ({ page }) => {
  const seen = await watch(page);
  const key = await alphaKey(page);
  await withSession(page);
  for (const hash of ['#run=unknown.nvim-0123456789ab', `#run=${key}&file=..%2Fetc`, `#run=${key}&file=--all`, '#run=alpha.nvim']) {
    await page.goto(`/${hash}`);
    await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible(ENGINE);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
  }
  expect(seen.starts).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
