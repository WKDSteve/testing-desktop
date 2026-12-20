import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { origin } from './hub';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// A run through the engine from the page, against the real hub and the real engine (e2e/hub.ts): the spec files of
// alpha.nvim run through testing.nvim's command line, the page follows the run to its verdict and shows the end of
// what the engine wrote. The page asks nothing of anywhere but the hub, breaks no policy and writes no error to the
// console.

test.use({ locale: 'en-US' });

// Its waits for the real engine have the patience of e2e/patience.ts.
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function watch(page: Page): Promise<{ errors: string[]; foreign: string[] }> {
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== origin()) foreign.push(r.url());
  });
  await watchViolations(page);
  return { errors, foreign };
}

/**
 * The real key of alpha.nvim, asked of the hub with the test's own session. Not taken from a response of the page it
 * watches: a read of the fleet that the page aborts, or answers from what it holds, never comes, and a stand-in that
 * waits for it held the page's read of the run, and with it the opening of the repository, until the test timed out.
 */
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

test('the spec files of a repository run through the engine from the page, to their verdict', async ({ page }) => {
  const seen = await watch(page);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible(ENGINE);
  await expect(page.getByRole('heading', { name: 'Run', exact: true })).toBeVisible(ENGINE);

  // A file text the hub would refuse is said, not sent.
  const field = page.getByLabel('Spec files whose name holds');
  await field.fill('--trust');
  await expect(page.getByText('Letters, digits and _ - . / only')).toBeVisible();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  // The button is not locked for it: it is pressed, nothing is sent, and the cursor goes back to the field.
  await page.getByLabel('Spec files whose name holds').blur();
  await page.getByRole('button', { name: 'Run these files' }).click();
  await expect(page.getByRole('button', { name: 'Run these files' })).toBeEnabled();
  await expect(field).toBeFocused();
  // Nothing typed is a problem only once the person tried: the words stand at the field, not before.
  await field.fill('');
  await expect(page.locator('#run-file-problem')).toHaveCount(0);
  await page.getByRole('button', { name: 'Run these files' }).click();
  await expect(page.locator('#run-file-problem')).toContainText('Type part of a spec file name first');
  await expect(field).toHaveAttribute('aria-describedby', 'run-file-problem');
  await expect(field).toBeFocused();

  // The spec of alpha.nvim is red: the run says so, with the case in the end of what the engine wrote.
  await field.fill('alpha');
  await page.getByRole('button', { name: 'Run these files' }).click();
  await expect(page.getByText(/Last run, the spec files with .alpha.: red\./)).toBeVisible(ENGINE);
  await expect(page.getByText('The end of what testing.nvim wrote')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run the suite' })).toBeEnabled();

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
  await expectAccessible(page, 'run');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'run (dark)');
});

test("a run of a task's sheets says under its verdict what became of the task's block", async ({ page }, testInfo) => {
  const seen = await watch(page);
  // The run is the phone's to start (tasks mobil), so its state is stood in here: green sheets, and a task that
  // testing.nvim could not write. The key is the real one of alpha.nvim, asked of the hub by the test itself.
  const key = alphaKey(page);
  await page.route('**/api/testing/run', async (route) => {
    await route.fulfill({
      json: {
        schema: 1,
        kind: 'hub.run',
        available: true,
        run: {
          id: 7,
          key: await key,
          what: 'task',
          task: 'alpha.nvim/try-it',
          running: false,
          exit: 1,
          verdict: 'not_written',
          started: 1,
          ended: 2,
          output: 'sheet try-it: pass\ntesting sheets: task alpha.nvim/try-it failed: conflict: stale',
          block: { written: false, outcome: 'failed' },
          sheets_red: false,
        },
      },
    });
  });
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByText('Last run, the test sheets of alpha.nvim/try-it: the sheets are green, but the task was not written.')).toBeVisible(ENGINE);
  await expect(page.getByText('The result is not in the task: testing.nvim could not write it (failed).')).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `task block (${colorScheme})`);
    await page.getByText('The result is not in the task').scrollIntoViewIfNeeded();
    await testInfo.attach(`block-${colorScheme}`, { body: await page.screenshot(), contentType: 'image/png' });
  }
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
test(`a run under way can be aborted from the page, and then reads as stopped (${scheme})`, async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: scheme });
  const seen = await watch(page);
  // What the hub does with an abort (the run and every process it started end) is its own test, against a stand-in
  // that starts a process (crates/testing-hub/tests/it/launch.rs). Here the hub's state is stood in, so that the run is
  // under way for as long as the page needs: the real suite of the fixture ends within a second.
  const key = alphaKey(page);
  let running = true;
  const aborts: string[] = [];
  const stateOf = async () => ({
    schema: 1,
    kind: 'hub.run',
    available: true,
    run: { id: 4, key: await key, what: 'suite', running, exit: null, verdict: running ? null : 'stopped', started: 1, ended: running ? null : 2, output: '' },
  });
  await page.route('**/api/testing/run', async (route) => route.fulfill({ json: await stateOf() }));
  await page.route('**/api/testing/run/abort', async (route) => {
    aborts.push(route.request().postData() ?? '');
    const answer = await stateOf();
    running = false;
    await route.fulfill({ status: 202, json: answer });
  });
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByText('A run is under way: the suite.')).toBeVisible(ENGINE);
  // While it runs nothing else can be started, and the one thing to do is to end it.
  await expect(page.getByRole('button', { name: 'Run the suite' })).toBeDisabled();
  const abort = page.getByRole('button', { name: 'Abort the run' });
  await abort.hover();
  await abort.focus();
  await expectAccessible(page, `run under way, the focus on the abort (${scheme})`);
  await abort.scrollIntoViewIfNeeded();
  await testInfo.attach(`abort-${scheme}`, { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Enter');
  await expect(page.getByText('Last run, the suite: stopped.')).toBeVisible({ timeout: 15_000 });
  await expect(abort).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run the suite' })).toBeEnabled();
  expect(aborts).toEqual(['{}']);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
}
