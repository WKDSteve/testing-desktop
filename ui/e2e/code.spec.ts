import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, isMachineFault, type Page } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The functions and classes of a repository in the editor of the real hub. The hub's answer of `targets` is stood in for
// (`page.route`): what is tested is the page. What the hub asks of the engine is `src/targets.rs` and `tests/it/usage.rs`.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

const M = 'lua/app/math.lua';
const S = 'lua/app/stack.lua';
const of = (id: string, file: string, line: number, kind: string, more: object = {}) => ({
  id, file, line, kind, module: id.split('#')[0], name: id.split('#')[1], public: true, params: [], specs: [], ...more,
});
const TARGETS = [
  of('app.math#M.add', M, 6, 'function', { params: [{ name: 'a', type: 'number', optional: false }, { name: 'b', optional: true }], specs: [{ file: 'TESTS/math_spec.lua', status: 'pass', stale: true }] }),
  of('app.math#helper', M, 14, 'function', { public: false }),
  of('app.stack#App.Stack', S, 2, 'class', {
    role: 'class', reason: 'index', constructor: 'app.stack#Stack.new', extends: ['App.List'],
    members: [
      { name: 'Stack.new', line: 5, params: [], target: 'app.stack#Stack.new' },
      { name: 'Stack:pop', line: 9, params: [], target: 'app.stack#Stack:pop' },
    ],
  }),
  of('app.stack#Stack.new', S, 5, 'function', { class: 'app.stack#App.Stack' }),
  of('app.stack#Stack:pop', S, 9, 'method', { class: 'app.stack#App.Stack', specs: [{ file: 'TESTS/stack_spec.lua', status: 'fail', stale: false }] }),
];
const ok = { schema: 1, kind: 'hub.targets', status: 'ok', targets: TARGETS, omitted: 0 };
const word = (status: string) => ({ schema: 1, kind: 'hub.targets', status, targets: null, omitted: null });

const tree = (page: Page) => page.getByRole('tree', { name: 'Modules, classes and functions' });
const labels = (page: Page) => tree(page).getByRole('treeitem').locator('.mono').allTextContents();

/** The editor of a repository; the hub answers `targets` with these, one after the other, the last one for ever. */
async function open(page: Page, repo: string, ...answers: unknown[]): Promise<{ asked: () => number; errors: string[] }> {
  let asked = 0;
  const errors: string[] = [];
  page.on('console', (m) => void (m.type() === 'error' && errors.push(m.text())));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/testing/targets?*', (route) => route.fulfill({ json: answers[Math.min(asked++, answers.length - 1)] }));
  await watchViolations(page);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await page.getByRole('button', { name: repo }).click(ENGINE);
  await page.getByRole('button', { name: 'Edit test cases' }).click(ENGINE);
  await expect(page.getByRole('heading', { name: `Test cases of ${repo}` })).toBeVisible();
  return { asked: () => asked, errors };
}

const section = (page: Page) => page.getByRole('heading', { name: 'Functions and classes of the repository' });

test('the tree of the code is read when it is opened, waits for the engine, and is walked with the keys', async ({ page }) => {
  const seen = await open(page, 'beta.nvim', word('reading'), ok);
  await expect(section(page)).toBeVisible(ENGINE);
  expect(seen.asked()).toBe(0);
  await section(page).click();
  await expect(tree(page)).toBeVisible();
  expect(seen.asked()).toBe(2);
  expect(await labels(page)).toEqual(['app.math', 'app.stack']);

  const first = tree(page).getByRole('treeitem').first();
  await first.focus();
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'End']) await page.keyboard.press(key);
  const pop = tree(page).getByRole('treeitem', { name: 'Stack:pop' });
  await expect(pop).toBeFocused();
  await expect(pop).toHaveAttribute('aria-level', '3');
  await expect(pop).toHaveAttribute('aria-selected', 'true');
  await expect(pop).toContainText('red spec');
  await expect(tree(page).locator('[tabindex="0"]')).toHaveCount(1);
  const what = page.locator('.what');
  await expect(what.getByRole('heading', { name: 'Stack:pop()' })).toBeVisible();
  await expect(what).toContainText('TESTS/stack_spec.lua: failed');
  await page.keyboard.press('ArrowLeft');
  await expect(what).toContainText('It is its own __index.');
  await expect(what).toContainText('app.stack#Stack.new');
  await expect(what).toContainText('App.List');

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectAccessible(page, `the code of a repository (${scheme})`);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await expectAccessible(page, 'the code of a repository, narrow');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // closed and opened again: what was read stays; Read again asks
  await section(page).click();
  await section(page).click();
  await expect(tree(page)).toBeVisible();
  expect(seen.asked()).toBe(2);
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect.poll(seen.asked).toBe(3);
  await expect(tree(page)).toBeVisible();
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a filter opens what it finds, classes can be shown as tables, and internal functions on request', async ({ page }) => {
  await open(page, 'beta.nvim', ok);
  await section(page).click();
  await page.getByRole('searchbox', { name: 'Filter' }).fill('stack');
  await expect.poll(() => labels(page)).toEqual(['app.stack', 'App.Stack', 'Stack.new', 'Stack:pop']);
  await expect(page.getByText('Shown: 3')).toBeVisible();
  await page.getByRole('radio', { name: 'tables' }).check();
  await expect.poll(() => labels(page)).toEqual(['app.stack', 'Stack.new', 'Stack:pop']);
  await page.getByRole('searchbox', { name: 'Filter' }).fill('helper');
  // the palette of the page has the same words
  await expect(page.getByRole('region').getByText('Nothing matches.')).toBeVisible();
  await expect(tree(page)).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Also internal functions' }).check();
  await expect.poll(() => labels(page)).toEqual(['app.math', 'helper']);
  await tree(page).getByRole('treeitem', { name: 'helper' }).click();
  await expect(page.locator('.what')).toContainText('No spec names it.');
});

test('without a list the page says why, and asks again on request', async ({ page }) => {
  const seen = await open(page, 'beta.nvim', word('no_code'), ok);
  await section(page).click();
  await expect(page.getByText('There is nothing to read: the repository has no lua folder')).toBeVisible();
  expect(seen.asked()).toBe(1);
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(tree(page)).toBeVisible();
});

test('a function becomes a test case that calls it: it runs green, and red when it returns something else', async ({ page }) => {
  const root = (JSON.parse(readFileSync(STATE, 'utf8')) as { root: string }).root;
  const file = join(root, 'repos', 'alpha.nvim', 'TESTS', 'cases', 'vim-fs-basename.case.json');
  // a module every Neovim has: the repositories of the tests have no Lua of their own
  const basename = of('vim.fs#M.basename', 'lua/vim/fs.lua', 1, 'function', { params: [{ name: 'file', type: 'string', optional: false }] });
  const hidden = of('vim.fs#helper', 'lua/vim/fs.lua', 9, 'function', { public: false });
  const seen = await open(page, 'alpha.nvim', { ...ok, targets: [basename, hidden] });
  try {
    await section(page).click();
    await page.getByRole('checkbox', { name: 'Also internal functions' }).check();
    await page.getByRole('searchbox', { name: 'Filter' }).fill('vim.fs');
    await tree(page).getByRole('treeitem', { name: 'helper' }).click();
    const make = page.getByRole('button', { name: 'New test case for this function' });
    await expect(page.locator('.what')).toContainText('A test case cannot call it');
    await expect(make).toHaveCount(0);
    await tree(page).getByRole('treeitem', { name: 'M.basename' }).click();

    // given up: the button has the focus back
    await make.click();
    const id = page.getByRole('textbox', { name: /^Id/ });
    await expect(id).toBeFocused();
    await expect(id).toHaveValue('vim-fs-basename');
    await expectAccessible(page, 'the form for a test case of a function');
    await page.keyboard.press('Escape');
    await expect(make).toBeFocused();

    await make.click();
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByRole('heading', { name: /vim-fs-basename\.case\.json/ })).toBeVisible(ENGINE);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      engine: 'rpc',
      steps: [{ call: { require: 'vim.fs', fn: 'basename' }, args: [''], note: 'M.basename(file: string)' }],
    });

    const run = page.getByRole('button', { name: 'Run', exact: true });
    const line = page.getByRole('group', { name: 'Run the test case' }).getByRole('status');
    const field = (name: string) => page.getByRole('textbox', { name: `${name} of step 1` });
    const save = async () => {
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(run).toBeEnabled(ENGINE);
      await run.click();
    };
    await field('args').fill('["a/b.lua"]');
    await field('returns').fill('"b.lua"');
    await save();
    await expect(line).toContainText('finished: pass', ENGINE);
    await field('returns').fill('"c.lua"');
    await save();
    await expect(line).toContainText('step 1 failed', ENGINE);
    await expect(page.locator('.run-failure')).toContainText('b.lua');
    // the hub has one run at a time: one that waits at its red step would keep the tests after this from theirs
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(line).toContainText('finished: fail', ENGINE);
  } finally {
    rmSync(file, { force: true });
  }
  expect(seen.errors.filter((l) => !isMachineFault(l))).toEqual([]);
});
