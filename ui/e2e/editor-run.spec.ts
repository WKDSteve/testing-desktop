import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { origin } from './hub';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// A test case runs from the editor through the real hub and the real engine (`testing sheets step` with the path of
// the case file): count.case.json of alpha.nvim (e2e/hub.ts) is an rpc case whose third step fails on purpose. The
// table marks where each step stands, a red step with its message; a breakpoint stops the run before its step.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const state = (): { token: string; root: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; root: string };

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

/** The header cell of step `n`: its number and, in a run, where it stands. */
const rowHead = (page: Page, n: number) => page.locator(`table.steps tr[data-at="${n - 1}"]:not(.slot) > th`);
const runLine = (page: Page) => page.getByRole('group', { name: 'Run the test case' }).getByRole('status');

test('a test case runs from the editor: a breakpoint stops it, each step shows where it stands, the red one why', async ({ page }) => {
  const seen = await watch(page);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await page.getByRole('button', { name: 'Edit test cases' }).click(ENGINE);
  await page.getByRole('treeitem', { name: /^count/ }).click(ENGINE);
  await expect(page.getByRole('heading', { name: /count\.case\.json/ })).toBeVisible(ENGINE);

  // a draft with changes does not run: the run reads the file
  const run = page.getByRole('button', { name: 'Run', exact: true });
  await expect(run).toBeEnabled(ENGINE);
  await page.getByRole('textbox', { name: 'Note of step 1' }).fill('changed');
  await expect(run).toBeDisabled();
  await expect(runLine(page)).toHaveText('Save the changes first: the run reads the file.');
  // leaving the editor with them asks first; Stay keeps the draft
  await page.getByRole('button', { name: /Back to the repository/ }).click();
  await expect(page.getByText('count.case.json has changes that are not saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Stay', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Note of step 1' })).toHaveValue('changed');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(run).toBeEnabled(ENGINE);

  // a breakpoint on step 2, then Run: step 1 passes, the run waits before step 2
  const brk = page.getByRole('button', { name: 'Breakpoint on step 2' });
  await brk.click();
  await expect(brk).toHaveAttribute('aria-pressed', 'true');
  await run.click();
  await expect(rowHead(page, 1)).toContainText('pass', ENGINE);
  await expect(rowHead(page, 2)).toContainText('next', ENGINE);
  await expect(runLine(page)).toContainText('paused before step 2');
  await expectAccessible(page, 'a run of a case paused at a breakpoint');

  // Continue: step 2 passes, step 3 fails and says why; the run waits at the red step
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(rowHead(page, 3)).toContainText('fail', ENGINE);
  await expect(rowHead(page, 2)).toContainText('pass');
  await expect(page.locator('table.steps tr[data-at="2"] .run-failure')).toContainText('alpha_count == 2');
  await expect(runLine(page)).toContainText('step 3 failed');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a red step of a run of a case (dark)');

  // on to the end: the run is over, Run is offered again
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(runLine(page)).toContainText('finished: fail', ENGINE);
  await expect(run).toBeEnabled();
  await expect(rowHead(page, 3)).toContainText('fail');

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

// hostile.nvim has no folder TESTS/cases: the first case made in the editor makes it, and runs there.
test('the first test case of a repository without TESTS/cases is made in the editor and runs there', async ({ page }) => {
  const seen = await watch(page);
  const tests = join(state().root, 'repos', 'hostile.nvim', 'TESTS');
  const cases = join(tests, 'cases');
  // the Neovim of an rpc case starts with this file: a plugin has it, the repositories of the tests do not
  const init = join(tests, 'minimal_init.lua');
  expect(existsSync(cases)).toBe(false);
  mkdirSync(tests, { recursive: true });
  writeFileSync(init, '-- the child editor of the cases of hostile.nvim\n');
  try {
    await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
    await page.goto('/');
    await page.getByRole('button', { name: 'hostile.nvim' }).click();
    await page.getByRole('button', { name: 'Edit test cases' }).click(ENGINE);
    await expect(page.getByRole('tree')).toBeVisible(ENGINE);
    await page.getByRole('button', { name: 'New test case' }).click();
    await page.getByRole('textbox', { name: /^Id/ }).fill('first');
    await page.getByRole('combobox', { name: 'Engine' }).selectOption('rpc');
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.locator('section.editor > [role="status"]')).toContainText('first.case.json created.', ENGINE);
    expect(existsSync(join(cases, 'first.case.json'))).toBe(true);

    await page.getByRole('combobox', { name: 'Action of a new step' }).selectOption('expect', ENGINE);
    await page.getByRole('button', { name: 'Add step' }).click();
    await page.getByRole('textbox', { name: 'Target of step 1' }).fill('1 + 1 == 2');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const run = page.getByRole('button', { name: 'Run', exact: true });
    await expect(run).toBeEnabled(ENGINE);
    await run.click();
    await expect(runLine(page)).toContainText('finished: pass', ENGINE);
    await expect(rowHead(page, 1)).toContainText('pass');

    // without the file no child editor starts: no step says so, the line under the run does
    const reasons = page.getByRole('group', { name: 'Run the test case' }).getByRole('list', { name: 'Failures' });
    await expect(reasons).toHaveCount(0);
    rmSync(init);
    await run.click();
    await expect(runLine(page)).toContainText('finished: fail', ENGINE);
    await expect(reasons).toContainText('TESTS/minimal_init.lua');
    await expect(reasons).not.toContainText(state().root);
    await expectAccessible(page, 'a run of a case that failed outside a step');
  } finally {
    rmSync(cases, { recursive: true, force: true });
    rmSync(init, { force: true });
  }
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

// all.list.json of alpha.nvim runs green.case.json, then count.case.json, through `testing sheets run --list`.
test('an execution list runs its cases in its order: the list and each case say how they ended', async ({ page }) => {
  const seen = await watch(page);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await page.getByRole('button', { name: 'Edit test cases' }).click(ENGINE);
  await page.getByRole('treeitem', { name: /^all/ }).first().click(ENGINE);
  await expect(page.getByRole('heading', { name: /all\.list\.json/ })).toBeVisible(ENGINE);

  const group = page.getByRole('group', { name: 'Run the list' });
  const start = group.getByRole('button', { name: 'Run the list' });
  await expect(start).toBeEnabled(ENGINE);
  await start.click();
  await expect(group.getByRole('status')).toHaveText('Last run of the list: red.', ENGINE);
  await expect(page.locator('ol.cases > li')).toHaveText([/^\s*green\s+passed\s*$/, /^\s*count\s+failed\s*$/]);
  await expect(start).toBeEnabled();
  await expectAccessible(page, 'the last run of an execution list');

  // the case says how it ended in the run of the list
  await page.getByRole('treeitem', { name: /^count/ }).first().click();
  await expect(page.getByRole('heading', { name: /count\.case\.json/ })).toBeVisible(ENGINE);
  await expect(page.getByText('In the last run of the list all.list.json: failed.')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a case in the last run of a list (dark)');

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
