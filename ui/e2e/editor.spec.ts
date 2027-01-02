import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test as base, type Page } from './fixture';
import { focusOutside } from './focus';
import { isMachineFault } from './fixture';
import { filesOf, putBack } from './folder';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { git, origin, runSheet } from './hub';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The editor of the test cases against the real hub (e2e/hub.ts): beta.nvim has the examples of the schema in its
// TESTS/cases. The tree shows them, and every change made with the mouse, the keyboard or the context menu is a file
// the hub wrote through its core. The page asks nothing of anywhere but the hub and writes no error to the console.

// The folder of the cases is as it was after every test, a failed one too: what it left would fail the tests after it.
// An automatic fixture is set up before the page and ends after it, so no page writes there any more.
const test = base.extend<{ caseFiles: void }>({
  caseFiles: [
    async ({}, use) => {
      const before = filesOf(casesDir());
      await use();
      putBack(casesDir(), before);
    },
    { auto: true },
  ],
});

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const state = (): { token: string; root: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; root: string };
const casesDir = (): string => join(state().root, 'repos', 'beta.nvim', 'TESTS', 'cases');
const read = (name: string): Record<string, unknown> => JSON.parse(readFileSync(join(casesDir(), name), 'utf8')) as Record<string, unknown>;
const names = (): string[] => readdirSync(casesDir()).sort();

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

async function openEditor(page: Page): Promise<void> {
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await page.getByRole('button', { name: 'Edit test cases' }).click(ENGINE);
  await expect(page.getByRole('heading', { name: 'Test cases of beta.nvim' })).toBeVisible();
  await expect(page.getByRole('tree')).toBeVisible(ENGINE);
}

/** The live region of the editor: what the last change did. */
const said = (page: Page) => page.locator('section.editor > [role="status"]');
const item = (page: Page, name: string | RegExp) => page.getByRole('treeitem', { name });

test('the tree shows the test cases, modules and lists, and is walked with the keys of a tree', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  const tree = page.getByRole('tree', { name: 'Test cases, modules and run lists' });
  await expect(item(page, /^Test cases/)).toHaveAttribute('aria-expanded', 'true');
  await expect(item(page, /^sign-in/)).toBeVisible();
  await expect(item(page, /^login/)).toBeVisible();
  await expect(item(page, /^smoke/)).toHaveAttribute('aria-expanded', 'false');

  // the keys: into the tree, down to the first case, Enter opens it on the right
  await tree.getByRole('treeitem').first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(item(page, /^float/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /float\.case\.json/ })).toBeVisible(ENGINE);
  await expect(item(page, /^float/)).toHaveAttribute('aria-selected', 'true');
  // Left to the group, Left closes it, Right opens it again
  await page.keyboard.press('ArrowLeft');
  await expect(item(page, /^Test cases/)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(item(page, /^float/)).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(item(page, /^float/)).toBeVisible();
  // the list opens with Right and shows the cases it runs, in order
  await item(page, /^smoke/).focus();
  await page.keyboard.press('ArrowRight');
  await expect(item(page, /^smoke/)).toHaveAttribute('aria-expanded', 'true');
  const members = page.locator('[role="treeitem"].member');
  await expect(members).toHaveText([/sign-in/, /float/]);

  await expectAccessible(page, 'the editor of the test cases');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'the editor of the test cases (dark)');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a new case, a rename with F2, a move in a list and a delete are files the hub wrote', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);

  // a new test case through the form
  await page.getByRole('button', { name: 'New test case' }).click();
  const id = page.getByRole('textbox', { name: /^Id/ });
  await expect(id).toBeFocused();
  await id.fill('bad id');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(id).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('The id takes letters')).toBeVisible();
  await id.fill('checkout');
  await page.getByRole('textbox', { name: 'Title' }).fill('Check out a cart');
  // the engines are those of the catalog of the pinned engine, in its order (pty too), not a list of the page's own
  await expect(page.getByRole('combobox', { name: 'Engine' }).getByRole('option')).toHaveText(['rpc', 'pty', 'browser', 'webview', 'desktop', 'manual'], ENGINE);
  await page.getByRole('combobox', { name: 'Engine' }).selectOption('browser');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('checkout.case.json created.', ENGINE);
  await expect(item(page, /^checkout/)).toBeFocused();
  expect(read('checkout.case.json')).toEqual({
    schema: 'testing-case/1',
    kind: 'case',
    id: 'checkout',
    title: 'Check out a cart',
    engine: 'browser',
    steps: [],
  });

  // the context menu adds it to the run list
  await item(page, /^checkout/).press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Add to the run list smoke' }).click();
  await expect(said(page)).toContainText('smoke.list.json changed.', ENGINE);
  expect(read('smoke.list.json')['cases']).toEqual(['sign-in', 'float', 'checkout']);

  // in the list, Alt+Up moves it one up
  await item(page, /^smoke/).focus();
  await page.keyboard.press('ArrowRight');
  const last = page.locator('[role="treeitem"].member').nth(2);
  await expect(last).toHaveText(/checkout/);
  await last.focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(page.locator('[role="treeitem"].member').nth(1)).toBeFocused(ENGINE);
  expect(read('smoke.list.json')['cases']).toEqual(['sign-in', 'checkout', 'float']);

  // F2 renames the case, and the list that runs it follows
  await item(page, /^checkout/).first().focus();
  await page.keyboard.press('F2');
  const to = page.getByRole('textbox', { name: /^Id/ });
  await expect(to).toHaveValue('checkout');
  await to.fill('buy');
  await page.keyboard.press('Enter');
  await expect(said(page)).toContainText('Renamed to buy.case.json.', ENGINE);
  expect(names()).toContain('buy.case.json');
  expect(names()).not.toContain('checkout.case.json');
  expect(read('buy.case.json')['id']).toBe('buy');
  expect(read('smoke.list.json')['cases']).toEqual(['sign-in', 'buy', 'float']);

  // Delete asks first; Escape keeps the file, the button deletes it
  await item(page, /^buy/).first().focus();
  await page.keyboard.press('Delete');
  const asked = page.getByRole('alertdialog', { name: 'Delete buy.case.json?', description: /what was not is gone/ });
  await expect(asked).toBeVisible();
  // the safe answer has the focus, so Enter keeps the file
  await expect(asked.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await focusOutside(page, 'dialog[open]')).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(asked).toHaveCount(0);
  await expect(item(page, /^buy/).first()).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(asked.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(asked).toHaveCount(0);
  await expect(item(page, /^buy/).first()).toBeFocused();
  expect(names()).toContain('buy.case.json');
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(said(page)).toContainText('buy.case.json deleted.', ENGINE);
  expect(names()).not.toContain('buy.case.json');
  // the list names a case that is gone now: the tree says so
  await expect(page.locator('[role="treeitem"].member.missing')).toHaveText(/buy/);

  // the list back as it was, for the tests after this one
  await page.locator('[role="treeitem"].member.missing').focus();
  await page.keyboard.press('Delete');
  await expect.poll(() => read('smoke.list.json')['cases'], ENGINE).toEqual(['sign-in', 'float']);

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('Delete pressed before the closed question has given its answer asks again, and a yes is about the file it named', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await item(page, /^float/).first().focus();
  await page.keyboard.press('Delete');
  const about = (file: string) => page.getByRole('alertdialog', { name: `Delete ${file}?` });
  await expect(about('float.case.json')).toBeVisible();
  // The browser closes the box and gives the focus back at once; its `close` event comes in a task of its own. A key
  // between the two is rare by hand (seen on the CI, 2026-12-25), so both are done in one task here.
  const answerThenDelete = (answer: string, on: string): Promise<void> =>
    page.evaluate(
      ([label, name]) => {
        const button = [...document.querySelectorAll<HTMLElement>('dialog[open] button')].find((b) => b.textContent === label);
        const node = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((n) => n.textContent?.trim().startsWith(name));
        if (!button || !node) throw new Error('no such button or file');
        button.click();
        node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      },
      [answer, on] as const,
    );
  await answerThenDelete('Cancel', 'float');
  await expect(about('float.case.json')).toBeVisible();
  await expect(about('float.case.json').getByRole('button', { name: 'Cancel' })).toBeFocused();
  await answerThenDelete('Delete', 'sign-in');
  await expect(said(page)).toContainText('float.case.json deleted.', ENGINE);
  expect(names()).not.toContain('float.case.json');
  expect(names()).toContain('sign-in.case.json');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('a case dragged onto a run list joins it', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await item(page, /^smoke/).focus();
  await page.keyboard.press('ArrowRight');
  const before = read('smoke.list.json')['cases'] as string[];
  await item(page, /^float/).first().dragTo(item(page, /^smoke/));
  await expect(said(page)).toContainText('smoke.list.json changed.', ENGINE);
  expect(read('smoke.list.json')['cases']).toEqual([...before, 'float']);
  // and taken out again with its context menu
  await page.locator('[role="treeitem"].member').nth(before.length).press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Take out of the list' }).click();
  await expect.poll(() => read('smoke.list.json')['cases'], ENGINE).toEqual(before);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('a browser case is built in the table: actions and targets from dropdowns, problems marked before it is saved', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await page.getByRole('button', { name: 'New test case' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('search');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('search.case.json created.', ENGINE);
  await expect(page.getByText('No step yet')).toBeVisible(ENGINE);
  const action = page.getByRole('combobox', { name: 'Action of a new step' });
  const add = page.getByRole('button', { name: 'Add step' });

  // open a page: the action from the dropdown, the address typed in
  await action.selectOption('open');
  await add.click();
  await page.getByRole('textbox', { name: 'Target of step 1' }).fill('http://127.0.0.1:9/');

  // a click without a target: the core marks the cell before anything is saved
  await action.selectOption('click');
  await add.click();
  const target2 = page.getByRole('textbox', { name: 'Target of step 2' });
  await expect(target2).toHaveAttribute('aria-invalid', 'true', ENGINE);
  await expect(page.getByText('must be a text or an object')).toBeVisible();
  await expect(page.getByText('Changed, not saved yet.')).toBeVisible();
  await expect(page.getByText('The core finds problems: 1.')).toBeVisible();
  // the target from the module of the case's engine
  await page.getByRole('combobox', { name: 'Target of step 2: a target of a module' }).selectOption({ label: 'login › submit' });
  await expect(page.getByText('The core finds no problem.')).toBeVisible(ENGINE);
  await expect(target2).toHaveCount(0);

  // a wait with a timeout among the further fields: a word is no number and is not taken
  await action.selectOption('wait');
  await add.click();
  await page.getByRole('textbox', { name: 'Target of step 3' }).fill('document.title !== ""');
  const more = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '3' }) }).locator('summary');
  await more.click();
  const timeout = page.getByRole('textbox', { name: 'timeout of step 3' });
  await timeout.fill('soon');
  await expect(timeout).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Not a number.')).toBeVisible();
  await timeout.fill('5000');
  await expect(timeout).toHaveAttribute('aria-invalid', 'false');

  // the action of a row changes in its dropdown, and the row moves up with its button
  await page.getByRole('combobox', { name: 'Action of step 3' }).selectOption('expect');
  await page.getByRole('textbox', { name: 'Target of step 3' }).fill('document.title !== ""');
  await page.getByRole('button', { name: 'Move step 3 up' }).click();
  await page.getByRole('textbox', { name: 'Note of step 3' }).fill('send it');

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('search.case.json saved.', ENGINE);
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  // the timeout of the wait stays: expect has one too (the catalog of the pinned engine)
  expect(read('search.case.json')['steps']).toEqual([
    { open: 'http://127.0.0.1:9/' },
    { expect: 'document.title !== ""', timeout: 5000 },
    { click: { module: 'login', target: 'submit' }, note: 'send it' },
  ]);
  // written in the canonical form: one step per line
  expect(readFileSync(join(casesDir(), 'search.case.json'), 'utf8')).toContain('    {"click":{"module":"login","target":"submit"},"note":"send it"}\n');

  // a change dropped with Discard; another file asked for while the draft has changes asks first
  await page.getByRole('button', { name: 'Remove step 1' }).click();
  await expect(page.getByRole('textbox', { name: 'Target of step 3' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByRole('textbox', { name: 'Target of step 1' })).toHaveValue('http://127.0.0.1:9/', ENGINE);
  await page.getByRole('textbox', { name: 'Title' }).fill('Search for a word');
  await item(page, /^float/).click();
  await expect(page.getByText('search.case.json has changes that are not saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Stay' }).click();
  await expect(page.getByRole('heading', { name: /search\.case\.json/ })).toBeVisible();
  await item(page, /^float/).click();
  await page.getByRole('button', { name: 'Save and go on' }).click();
  await expect(page.getByRole('heading', { name: /float\.case\.json/ })).toBeVisible(ENGINE);
  expect(read('search.case.json')['title']).toBe('Search for a word');

  await expectAccessible(page, 'the table of the steps');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'the table of the steps (dark)');

  // gone again, for the tests after this one
  await item(page, /^search/).focus();
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(said(page)).toContainText('search.case.json deleted.', ENGINE);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a module dragged into a case is a module step; its targets are rows with an action, and follow the module', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await page.getByRole('button', { name: 'New test case' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('with-module');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('with-module.case.json created.', ENGINE);

  // the module login from the tree onto the table: one step on its first target, the others as rows without a step
  await item(page, /^login/).dragTo(page.getByRole('group', { name: 'Steps (0)' }));
  await expect(page.getByRole('row', { name: 'Module login' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Action of step 1' })).toHaveValue('wait');
  await expect(page.getByRole('combobox', { name: 'Target of step 1: a target of a module' })).toHaveValue('["login","password"]');
  const slot = (target: string) => page.getByRole('combobox', { name: `Action for the target ${target} of login` });
  await expect(slot('submit')).toBeVisible();
  await expect(slot('user')).toBeVisible();
  await expect(slot('welcome')).toBeVisible();

  // an action for a row makes it a step of the module; its value is typed in
  await slot('user').selectOption('fill');
  await expect(slot('user')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Value of step 2' }).fill('ada');
  await slot('submit').selectOption('click');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('with-module.case.json saved.', ENGINE);
  expect(read('with-module.case.json')['steps']).toEqual([
    { wait: { module: 'login', target: 'password' } },
    { fill: { module: 'login', target: 'user' }, value: 'ada' },
    { click: { module: 'login', target: 'submit' } },
  ]);

  // with the keyboard: the context menu of the module inserts it into the open case
  await item(page, /^login/).press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Insert into with-module.case.json' }).click();
  // right after the module step it joins it: one head, a fourth step
  await expect(page.getByRole('combobox', { name: 'Action of step 4' })).toHaveValue('wait');
  await expect(page.getByRole('row', { name: 'Module login' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByRole('combobox', { name: 'Action of step 4' })).toHaveCount(0, ENGINE);

  // the module gets a target: the case shows it as a row to give an action
  await item(page, /^login/).click();
  await expect(page.getByRole('heading', { name: /login\.module\.json/ })).toBeVisible(ENGINE);
  await page.getByRole('textbox', { name: 'Name of a new target' }).fill('remember');
  await page.getByRole('button', { name: 'Add target' }).click();
  await page.getByRole('textbox', { name: 'Target remember' }).fill('#remember');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('login.module.json saved.', ENGINE);
  expect((read('login.module.json')['targets'] as Record<string, unknown>)['remember']).toBe('#remember');
  // a text that is no target yet stays in its field only until the draft is read again (Discard)
  await page.getByRole('textbox', { name: 'Target remember' }).fill('{x');
  await page.getByRole('textbox', { name: 'Name of a new target' }).fill('later');
  await page.getByRole('button', { name: 'Add target' }).click();
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByRole('textbox', { name: 'Target later' })).toHaveCount(0, ENGINE);
  await expect(page.getByRole('textbox', { name: 'Target remember' })).toHaveValue('#remember');
  await item(page, /^with-module/).click();
  await expect(slot('remember')).toBeVisible(ENGINE);

  await expectAccessible(page, 'a module step in the table');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a module step in the table (dark)');

  // the module as it was, and the case gone, for the tests after this one
  await item(page, /^login/).click();
  await page.getByRole('button', { name: 'Remove the target remember' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('login.module.json saved.', ENGINE);
  await item(page, /^with-module/).focus();
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(said(page)).toContainText('with-module.case.json deleted.', ENGINE);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a value a step keeps is put into a later step at the caret, and an unknown name is marked at its field', async ({ page }) => {
  const seen = await watch(page);
  const doc = {
    schema: 'testing-case/1',
    kind: 'case',
    id: 'kept',
    title: 'Keeps a number',
    engine: 'rpc',
    steps: [{ lua: 'vim.g.order = 4711' }, { keep: 'vim.g.order' }, { expect: "'No. ' == 'No. 4711'" }],
  };
  writeFileSync(join(casesDir(), 'kept.case.json'), JSON.stringify(doc));
  await openEditor(page);
  await item(page, /^kept/).click();
  const insert = (what: string) => page.getByRole('button', { name: `Insert a kept value: ${what}` });
  const third = page.getByRole('textbox', { name: 'Target of step 3' });
  await expect(third).toBeVisible(ENGINE);
  // no name yet: the core says so at the field, and no field offers a value
  const as = page.getByRole('textbox', { name: 'as of step 2' });
  await expect(as).toHaveAttribute('aria-invalid', 'true');
  await expect(insert('Target of step 3')).toHaveCount(0);
  await as.fill('order');
  await expect(as).toHaveAttribute('aria-invalid', 'false', ENGINE);
  // the steps after it offer the value, the step itself and those before do not, and a note takes none
  await expect(insert('Target of step 3')).toBeVisible();
  await expect(insert('Target of step 2')).toHaveCount(0);
  await expect(insert('Target of step 1')).toHaveCount(0);
  await expect(insert('Note of step 3')).toHaveCount(0);

  // at the caret, with the keyboard alone; the focus comes back to the text, the caret behind the value
  await third.focus();
  await third.evaluate((el: HTMLInputElement) => el.setSelectionRange(5, 5));
  await page.keyboard.press('Tab');
  await expect(insert('Target of step 3')).toBeFocused();
  await page.keyboard.press('Enter');
  const names = page.getByRole('group', { name: 'Values kept by the steps before' });
  await expect(names).toBeVisible();
  await expectAccessible(page, 'the values to insert');
  await page.keyboard.press('Escape');
  await expect(names).toBeHidden();
  await expect(insert('Target of step 3')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(names.getByRole('button', { name: '${order}' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(names).toBeHidden();
  await expect(third).toHaveValue("'No. ${order}' == 'No. 4711'");
  await expect(third).toBeFocused();
  expect(await third.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(5 + '${order}'.length);

  // a name nothing keeps is marked at its field, in the words of the engine
  await third.fill("'No. ${oder}' == 'No. 4711'");
  await expect(page.getByText('no step before keeps ${oder} (kept so far: order); $${oder} is the text itself')).toBeVisible(ENGINE);
  await expect(third).toHaveAttribute('aria-invalid', 'true');
  await third.fill("'No. ${order}' == 'No. 4711'");
  await expect(third).toHaveAttribute('aria-invalid', 'false', ENGINE);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('kept.case.json saved.', ENGINE);
  expect(read('kept.case.json')['steps']).toEqual([{ lua: 'vim.g.order = 4711' }, { keep: 'vim.g.order', as: 'order' }, { expect: "'No. ${order}' == 'No. 4711'" }]);
  // and the engine runs it
  const beta = join(state().root, 'repos', 'beta.nvim');
  // beta.nvim has no init for the child editor (another test needs it so): there for this run only
  const init = join(beta, 'TESTS', 'minimal_init.lua');
  writeFileSync(init, '-- the child editor of this sheet\n');
  try {
    const run = runSheet(beta, 'kept');
    expect(run.status, run.output).toBe(0);
  } finally {
    rmSync(init);
  }
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a file the hub names as not committed is marked in the tree (the answer of the engine, stood in for)', async ({ page }) => {
  const seen = await watch(page);
  // beta.nvim is no repository of git, so the engine (`testing call cases`) says no file differs (the test after this
  // one checks it with git, on alpha.nvim): the answer of the real hub (`cases/changed`) names sign-in, light and dark.
  await page.route('**/api/testing/cases/changed?*', async (route) => {
    const response = await route.fetch();
    const doc = (await response.json()) as { files: string[] | null };
    doc.files = ['sign-in.case.json'];
    await route.fulfill({ response, json: doc });
  });
  await openEditor(page);
  await expect(item(page, /^sign-in/)).toContainText('not committed', ENGINE);
  await expect(item(page, /^float/)).not.toContainText('not committed');
  await expectAccessible(page, 'a file not committed in the tree');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a file not committed in the tree (dark)');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('a file the editor writes is marked as not committed, and no longer once it is committed (git, through the engine)', async ({ page }) => {
  const seen = await watch(page);
  // alpha.nvim is a repository of git with its test cases committed (e2e/hub.ts); the engine asks git
  const alpha = join(state().root, 'repos', 'alpha.nvim');
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  // the editor of alpha.nvim, from the page of the repository, once the engine has said what differs (the files of
  // the tree come first, its word after: a mark that is not there before it proves nothing)
  const open = async (): Promise<void> => {
    const answer = page.waitForResponse((r) => r.url().includes('/api/testing/cases/changed?') && r.ok(), ENGINE);
    await page.getByRole('button', { name: 'Edit test cases' }).click(ENGINE);
    await expect(page.getByRole('heading', { name: 'Test cases of alpha.nvim' })).toBeVisible();
    expect(((await (await answer).json()) as { files: unknown }).files).not.toBeNull();
    await expect(item(page, /^green/).first()).toBeVisible(ENGINE);
  };
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await open();
  await expect(item(page, /^green/).first()).not.toContainText('not committed');

  await item(page, /^green/).first().click();
  await page.getByRole('textbox', { name: 'Note of step 1' }).fill('holds, written by the editor');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('green.case.json saved.', ENGINE);
  await expect(item(page, /^green/).first()).toContainText('not committed', ENGINE);
  await expect(item(page, /^count/).first()).not.toContainText('not committed');

  git(alpha, 'commit', '--quiet', '-a', '-m', 'the note of green');
  await page.getByRole('button', { name: /Back to the repository/ }).click();
  await open();
  await expect(item(page, /^green/).first()).not.toContainText('not committed', ENGINE);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('a save on a file changed elsewhere offers to read it again, to compare, or to save the draft over it', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await page.getByRole('button', { name: 'New test case' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('clash');
  await page.getByRole('textbox', { name: /^Title/ }).fill('As created');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('clash.case.json created.', ENGINE);
  const file = join(casesDir(), 'clash.case.json');
  const otherHand = (title: string): void => writeFileSync(file, `${JSON.stringify({ ...read('clash.case.json'), title }, null, 2)}\n`);
  const title = page.getByRole('textbox', { name: 'Title' });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const asked = page.getByRole('group', { name: /clash\.case\.json was changed elsewhere/ });

  // the file is written by another hand while the draft has changes: the save is refused, the draft stays
  otherHand('From elsewhere');
  await title.fill('Mine');
  await save.click();
  await expect(asked).toBeVisible(ENGINE);
  await expect(asked).toBeFocused();
  await expect(said(page)).toContainText('clash.case.json was not saved');
  await expect(title).toHaveValue('Mine');
  // compared: the title of the file taken out, the one of the draft put in
  await page.getByRole('button', { name: 'Compare' }).click();
  const compare = page.locator('#editor-compare');
  await expect(compare.locator('del')).toContainText('"title": "From elsewhere"');
  await expect(compare.locator('ins')).toContainText('"title": "Mine"');
  await expectAccessible(page, 'a save refused on a changed file, compared');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a save refused on a changed file, compared (dark)');
  await page.emulateMedia({ colorScheme: 'light' });

  // kept: nothing written; saved over it: the draft is the file
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(asked).toHaveCount(0);
  expect(read('clash.case.json')['title']).toBe('From elsewhere');
  await save.click();
  await page.getByRole('button', { name: 'Save the draft over it' }).click(ENGINE);
  await expect(said(page)).toContainText('clash.case.json saved.', ENGINE);
  expect(read('clash.case.json')['title']).toBe('Mine');

  // read again: the draft goes, the file shows as it is now
  otherHand('Theirs again');
  await title.fill('Dropped');
  await save.click();
  await page.getByRole('button', { name: 'Read the file again (drop the draft)' }).click(ENGINE);
  await expect(title).toHaveValue('Theirs again', ENGINE);
  await expect(asked).toHaveCount(0);
  expect(read('clash.case.json')['title']).toBe('Theirs again');

  // gone again, for the tests after this one: a case without steps does not load in `testing sheets run`, which a
  // later test starts in this repository
  await item(page, /^clash/).focus();
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(said(page)).toContainText('clash.case.json deleted.', ENGINE);
  expect(existsSync(file)).toBe(false);
  // the browser itself logs each refused save (409); nothing else went wrong
  const refused = 'Failed to load resource: the server responded with a status of 409 (Conflict)';
  expect(seen.errors.filter((e) => e === refused)).toHaveLength(3);
  expect(seen.errors.filter((e) => e !== refused)).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('closing the page with unsaved changes asks first; without changes it closes at once', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await item(page, /^float/).click();
  await expect(page.getByRole('heading', { name: /float\.case\.json/ })).toBeVisible(ENGINE);
  const before = readFileSync(join(casesDir(), 'float.case.json'), 'utf8');
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.type());
    void d.dismiss();
  });

  // typed by the keyboard: the browser asks only on a page the person used
  const title = page.getByRole('textbox', { name: 'Title' });
  await title.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' (unsaved)');
  await expect(page.getByText('Changed, not saved yet.')).toBeVisible();
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  // staying: the page and its draft are still there, nothing was written
  expect(page.isClosed()).toBe(false);
  await expect(title).toHaveValue(/\(unsaved\)$/);
  expect(readFileSync(join(casesDir(), 'float.case.json'), 'utf8')).toBe(before);

  // the changes dropped: it closes without a question
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(title).not.toHaveValue(/\(unsaved\)$/, ENGINE);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed()).toBe(true);
  expect(asked).toEqual(['beforeunload']);
});

test('a browser case is made wholly in the editor, its head too, and runs green with testing sheets run', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await page.getByRole('button', { name: 'New test case' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('made');
  await page.getByRole('textbox', { name: /^Title/ }).fill('Made in the editor');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('made.case.json created.', ENGINE);

  // the steps: open the hub's own page, then expect it to have a title
  const action = page.getByRole('combobox', { name: 'Action of a new step' });
  const add = page.getByRole('button', { name: 'Add step' });
  await action.selectOption('open');
  await add.click();
  await page.getByRole('textbox', { name: 'Target of step 1' }).fill(`${origin()}/`);
  await action.selectOption('expect');
  await add.click();
  await page.getByRole('textbox', { name: 'Target of step 2' }).fill('document.title !== ""');

  // the further fields of the head: those of a browser case, none of an rpc case
  await page.getByText('More fields of the test case').click();
  await expect(page.getByRole('textbox', { name: 'Minimal init' })).toHaveCount(0);
  // the fields of a page in this machine's Chromium (left empty: the case runs below, on CI too): rare, so while they are
  // empty they wait in a folded group the keyboard opens
  const rare = page.getByText('Rare fields (8, empty)', { exact: true });
  await expect(page.getByRole('textbox', { name: 'Picked folder' })).toBeHidden();
  await rare.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Camera, microphone, screen' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Picked folder' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Device' }).locator('option')).toHaveText(['—', 'android']);
  await expect(page.getByRole('combobox', { name: 'Clipboard' }).locator('option')).toHaveText(['—', 'real']);
  // the touch screen does not go with a device: the core says so at the field; without a choice both go
  const touch = page.getByRole('combobox', { name: 'Touch screen' });
  await touch.selectOption('yes');
  await page.getByRole('combobox', { name: 'Device' }).selectOption('android');
  await expect(touch).toHaveAccessibleDescription(/does not go with device/, ENGINE);
  await page.getByRole('combobox', { name: 'Device' }).selectOption('—');
  await expect(touch).toHaveAttribute('aria-invalid', 'false', ENGINE);
  await touch.selectOption('—');
  // the browser of an extension is a name of .testing.lua and goes only with an extension: the core says so at the field,
  // which takes it out again
  const chromium = page.getByRole('textbox', { name: 'Browser of the extension' });
  await chromium.fill('beta');
  await expect(chromium).toHaveAccessibleDescription(/belongs to a browser case with an extension/, ENGINE);
  await chromium.fill('C:/chrome.exe');
  await expect(chromium).toHaveAccessibleDescription(/not a path/, ENGINE);
  await chromium.fill('');
  await expect(chromium).toHaveAttribute('aria-invalid', 'false', ENGINE);
  // the native host is a name and a path; the core says it goes only with an extension, at the field, and a name that
  // breaks Chromium's rule at the name; emptied, it goes
  const hostName = page.getByRole('textbox', { name: 'Name of the host', exact: true });
  const hostPath = page.getByRole('textbox', { name: 'Program of the host', exact: true });
  await hostPath.fill('target/debug/host${exe}');
  await hostName.fill('Not.Valid');
  await expect(page.getByText('belongs to a browser case with an extension')).toBeVisible(ENGINE);
  await expect(page.getByText("dot-separated parts of a-z, 0-9 and _ (Chromium's rule for a host)")).toBeVisible(ENGINE);
  await expect(hostName).toHaveAttribute('aria-invalid', 'true');
  await expect(hostName).toHaveAccessibleDescription(/Chromium's rule for a host/);
  await expect(hostPath).not.toHaveAccessibleDescription(/Chromium's rule/);
  await hostName.fill('');
  await hostPath.fill('');
  await expect(page.getByText('belongs to a browser case with an extension')).toHaveCount(0, ENGINE);
  await expect(hostName).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('textbox', { name: 'Task' }).fill('testing-desktop/editor-kopf-felder-eines-testfalls-bearbeiten-app-sizes');
  await page.getByRole('textbox', { name: 'Criteria for a person' }).fill('the page of the hub shows\n\nits title is not empty\n');
  // an app that is no name of .testing.lua: the core marks the field before anything is saved; emptied, it goes
  const app = page.getByRole('textbox', { name: /^App/ });
  await app.fill('not an app');
  await expect(app).toHaveAttribute('aria-invalid', 'true', ENGINE);
  await expect(page.getByText("an app of .testing.lua: letters, digits, '_', '-', '.'")).toBeVisible();
  await app.fill('');
  await expect(app).toHaveAttribute('aria-invalid', 'false', ENGINE);
  // a size: a word is marked and not taken, whole numbers are
  await page.getByRole('button', { name: 'Add a size' }).click();
  const width = page.getByRole('textbox', { name: 'Width 1 (px)' });
  await width.fill('wide');
  await expect(width).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('A size is two whole numbers from 1.')).toBeVisible();
  await width.fill('900');
  await page.getByRole('textbox', { name: 'Height 1 (px)' }).fill('700');
  await expect(width).toHaveAttribute('aria-invalid', 'false');
  await expect(page.getByText('The core finds no problem.')).toBeVisible(ENGINE);
  await expectAccessible(page, 'the further fields of the head');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'the further fields of the head (dark)');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('made.case.json saved.', ENGINE);
  const made = read('made.case.json');
  expect(made).toMatchObject({
    engine: 'browser',
    task: 'testing-desktop/editor-kopf-felder-eines-testfalls-bearbeiten-app-sizes',
    judge: ['the page of the hub shows', 'its title is not empty'],
    sizes: [{ rows: 700, cols: 900 }],
    steps: [{ open: `${origin()}/` }, { expect: 'document.title !== ""' }],
  });
  expect(made).not.toHaveProperty('app');
  expect(made).not.toHaveProperty('touch');
  expect(made).not.toHaveProperty('chromium');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);

  // the file runs as it is, through the engine as from a terminal
  const run = runSheet(join(state().root, 'repos', 'beta.nvim'), 'made');
  expect(run.status, run.output).toBe(0);
  expect(run.result?.['red'], run.output).toBe(false);
  // green, not only not red: a skip (a missing prerequisite) is no run of the case
  const sheets = run.result?.['sheets'] as { status?: string }[] | undefined;
  expect(sheets?.map((s) => s.status), run.output).toEqual(['pass']);

  // the engine kept the result of the run: the editor shows it at the case, read anew with the page (no run of the
  // hub's own stands in for it)
  await page.reload();
  await openEditor(page);
  await item(page, /^made/).click();
  const kept = page.locator('p.kept');
  await expect(kept.locator('.result')).toHaveText(/Last run: passed, .+ \(\d+(\.\d)? m?s\)\./, ENGINE);
  await expectAccessible(page, 'the last result the engine kept of a case');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('a stand-in program gets its answer and a pty case its tmux in the editor, and the file has them', async ({ page }, info) => {
  const seen = await watch(page);
  await openEditor(page);
  await page.getByRole('button', { name: 'New test case' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('stands');
  await page.getByRole('textbox', { name: /^Title/ }).fill('Stand-ins with an answer');
  await page.getByRole('combobox', { name: 'Engine' }).selectOption('pty');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('stands.case.json created.', ENGINE);
  await page.getByText('More fields of the test case').click();

  // two programs without an answer: a list of names
  const group = page.getByRole('group', { name: 'Stand-in programs' });
  const add = group.getByRole('button', { name: 'Add a program' });
  await add.click();
  await add.click();
  await group.getByRole('textbox', { name: 'Program 1', exact: true }).fill('git');
  await group.getByRole('textbox', { name: 'Program 2', exact: true }).fill('gh');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('stands.case.json saved.', ENGINE);
  expect(read('stands.case.json')['fakes']).toEqual(['git', 'gh']);

  // the answer opens with the keyboard; what is no exit code is marked at its part, and only there
  const exit = group.getByRole('textbox', { name: 'Exit code of program 1' });
  await expect(exit).toBeHidden();
  await group.getByText('Answer of program 1').focus();
  await page.keyboard.press('Enter');
  await exit.fill('300');
  await expect(exit).toHaveAccessibleDescription('a whole number from 0 to 255', ENGINE);
  const name = group.getByRole('textbox', { name: 'Program 1', exact: true });
  await expect(name).toHaveAttribute('aria-invalid', 'false');
  await exit.fill('1');
  await expect(exit).toHaveAttribute('aria-invalid', 'false', ENGINE);
  await group.getByRole('textbox', { name: 'Program 1 prints', exact: true }).fill('git version 2.50\n');
  // a name an object of programs has already is said on the page
  await group.getByRole('textbox', { name: 'Program 2', exact: true }).fill('git');
  await expect(group.getByText('This program is there already.')).toBeVisible();
  await group.getByRole('button', { name: 'Remove program 2' }).click();
  await expect(group.getByText('This program is there already.')).toHaveCount(0);

  await page.getByText(/^Rare fields/).click();
  const tmux = page.getByRole('combobox', { name: 'In tmux' });
  await tmux.selectOption('yes, allow-passthrough on');
  await expect(tmux).toHaveValue('on');
  await expect(tmux).toHaveAttribute('aria-invalid', 'false', ENGINE);
  await expectAccessible(page, 'a stand-in program with its answer');
  await info.attach('stand-ins', { body: await page.locator('section.editor').screenshot(), contentType: 'image/png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a stand-in program with its answer (dark)');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => read('stands.case.json'), ENGINE)
    .toMatchObject({ engine: 'pty', fakes: { git: { stdout: 'git version 2.50\n', exit_code: 1 } }, tmux: { allow_passthrough: true } });

  // read anew, the answer of the file shows at once
  await page.reload();
  await openEditor(page);
  await item(page, /^stands/).click();
  await expect(page.getByRole('combobox', { name: 'In tmux' })).toHaveValue('on', ENGINE);
  await expect(exit).toHaveValue('1');
  await expect(exit).toBeVisible();
  // gone again: a case without steps does not load, and a later test runs the sheets of this folder
  rmSync(join(casesDir(), 'stands.case.json'));
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a desktop case names a window that is open already in place of an app, and the core marks each part', async ({ page }, info) => {
  const seen = await watch(page);
  try {
    await openEditor(page);
    await page.getByRole('button', { name: 'New test case' }).click();
    await page.getByRole('textbox', { name: /^Id/ }).fill('attached');
    await page.getByRole('textbox', { name: /^Title/ }).fill('In a running program');
    await page.getByRole('combobox', { name: 'Engine' }).selectOption('desktop');
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(said(page)).toContainText('attached.case.json created.', ENGINE);
    // the head is open already: the core asks for an app there

    const group = page.getByRole('group', { name: 'A window that is open already (in place of an app)' });
    const program = group.getByRole('textbox', { name: 'Its program' });
    await program.fill('C:/x/notes.exe');
    await expect(program).toHaveAccessibleDescription('a file name, not a path', ENGINE);
    await expect(group.getByRole('textbox', { name: 'Part of its title' })).toHaveAttribute('aria-invalid', 'false');
    await program.fill('notes.exe');
    await expect(program).toHaveAttribute('aria-invalid', 'false', ENGINE);
    await group.getByRole('textbox', { name: 'Part of its title' }).fill('Notes');
    await expect(page.getByText('a desktop case names its app')).toHaveCount(0, ENGINE);
    await expectAccessible(page, 'a window that is open already');
    await info.attach('attach', { body: await page.locator('section.editor').screenshot(), contentType: 'image/png' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => read('attached.case.json')['attach'], ENGINE).toEqual({ title: 'Notes', program: 'notes.exe' });
  } finally {
    rmSync(join(casesDir(), 'attached.case.json'), { force: true });
  }
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the example of testing.nvim that runs in tmux opens without a problem and is saved byte for byte as it was', async ({ page }) => {
  const example = readFileSync(join(import.meta.dirname, '..', '..', 'crates', 'testcase-core', 'tests', 'fixtures', 'in-tmux.case.json'), 'utf8');
  const file = join(casesDir(), 'in-tmux.case.json');
  writeFileSync(file, example);
  try {
    const { title } = JSON.parse(example) as { title: string };
    await openEditor(page);
    await item(page, /^in-tmux/).click();
    await expect(page.getByText('The core finds no problem.')).toBeVisible(ENGINE);
    const name = page.getByRole('textbox', { name: /^Title/ });
    const save = page.getByRole('button', { name: 'Save', exact: true });
    // a change and its way back, each saved: what stands there is what the core wrote, not the file that was never touched
    await name.fill(`${title} (changed)`);
    await save.click();
    await expect.poll(() => readFileSync(file, 'utf8'), ENGINE).toContain('(changed)');
    await name.fill(title);
    await save.click();
    await expect.poll(() => readFileSync(file, 'utf8'), ENGINE).toBe(example);
  } finally {
    rmSync(file, { force: true });
  }
});

/** A scan of a sign-in page as `testing sheets scan` writes it (testing-scan/1), read from a file. */
const SCAN = {
  schema: 'testing-scan/1',
  engine: 'browser',
  app: null,
  url: 'http://localhost:5173/sign-in',
  size: { cols: 1280, rows: 800 },
  scanned_at: '2026-12-07T10:00:00Z',
  elements: [
    { id: 1, parent: null, depth: 0, role: 'main', name: '', testid: null, target: null, unique: false, matches: 0, suggested: null },
    { id: 2, parent: 1, depth: 1, role: 'form', name: 'Sign in', testid: null, target: { role: 'form', name: 'Sign in' }, unique: true, matches: 1, suggested: 'sign-in' },
    { id: 3, parent: 2, depth: 2, role: 'textbox', name: 'User', testid: 'user', target: '[data-testid="user"]', unique: true, matches: 1, suggested: 'user' },
    { id: 4, parent: 2, depth: 2, role: 'button', name: 'Sign in', testid: null, target: { role: 'button', name: 'Sign in' }, unique: true, matches: 1, suggested: 'sign-in' },
    { id: 5, parent: 1, depth: 1, role: 'link', name: 'More', testid: null, target: { role: 'link', name: 'More' }, unique: false, matches: 2, suggested: 'more' },
  ],
  problems: [],
};

test('targets of a module are picked from a scan: filtered, named, checked by the core and saved', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await page.getByRole('button', { name: 'New module' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('scanned');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('scanned.module.json created.', ENGINE);
  // one target typed by hand already: a picked name may not take it
  await page.getByRole('textbox', { name: 'Name of a new target' }).fill('user');
  await page.getByRole('button', { name: 'Add target' }).click();
  await page.getByRole('textbox', { name: 'Target user' }).fill('#user');

  await page.getByText('Take targets from a scan').click();
  await page.getByLabel('Scan file (JSON)').setInputFiles({ name: 'sign-in.scan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(SCAN)) });
  await expect(page.getByText('Scan of http://localhost:5173/sign-in (browser), 5 elements.')).toBeVisible();
  // an element no target finds alone cannot be picked, and says why
  const more = page.getByRole('checkbox', { name: 'link More' });
  await expect(more).toBeDisabled();
  await expect(more).toHaveAccessibleDescription('Its target finds 2 elements, not it alone.');

  // the filter keeps the matches with the elements around them
  await page.getByRole('searchbox', { name: 'Filter by role, name or test id' }).fill('user');
  await expect(page.getByRole('group', { name: 'Elements (3 of 5)' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'textbox User' }).check();
  const name = page.getByRole('textbox', { name: 'Name of the target for textbox “User”' });
  await expect(name).toHaveValue('user-2');
  await page.getByRole('searchbox', { name: 'Filter by role, name or test id' }).fill('');
  await page.getByRole('checkbox', { name: 'button Sign in' }).check();
  await expect(page.getByRole('textbox', { name: 'Name of the target for button “Sign in”' })).toHaveValue('sign-in');
  // a name the module has is refused and marked; renamed, it goes
  await name.fill('user');
  const add = page.getByRole('button', { name: 'Add 2 targets to the module' });
  await add.click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('The module has a target of that name already.');
  await expectAccessible(page, 'a scan with a refused name');
  await name.fill('login-user');
  await add.click();
  await expect(page.getByText('2 targets added to the draft. Save to keep them.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Target login-user' })).toHaveValue('[data-testid="user"]');
  await expect(page.getByText('The core finds no problem.')).toBeVisible(ENGINE);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a scan (dark)');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('scanned.module.json saved.', ENGINE);
  expect(read('scanned.module.json')['targets']).toEqual({
    user: '#user',
    'login-user': '[data-testid="user"]',
    'sign-in': { role: 'button', name: 'Sign in' },
  });
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('a scan shows which target is fragile and which frame steps a case needs', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'New module' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('framed');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('framed.module.json created.', ENGINE);
  await page.getByText('Take targets from a scan').click();
  const inside = { id: 2, parent: 1, depth: 1, role: 'button', name: 'Pay', text: null, testid: null, target: 'div > button', unique: true, matches: 1, suggested: 'pay', fragile: true, frames: ['#shop'] };
  const scan = { ...SCAN, elements: [SCAN.elements[0], inside] };
  await page.getByLabel('Scan file (JSON)').setInputFiles({ name: 'framed.scan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(scan)) });
  const pay = page.getByRole('checkbox', { name: /button Pay/ });
  await expect(pay).toHaveAccessibleDescription(/Fragile target\./);
  await expect(pay).toHaveAccessibleDescription(/\{"frame":"#shop"\} before the step on it and \{"frame":false\} after/);
  await expectAccessible(page, 'a fragile target in a frame');
});

test('a module of the engine desktop scans the window of an app: an app and no address, its targets the names of the window', async ({ page }) => {
  const seen = await watch(page);
  // The scan of a window needs the app and sheet-driver of appkit, which this machine does not run for the tests: the
  // hub's answer is stood in for, and what the page asks of it is kept.
  const asked: unknown[] = [];
  await page.route('**/api/testing/cases/scan', async (route) => {
    asked.push(route.request().postDataJSON());
    const elements = [
      { id: 1, parent: null, depth: 0, role: 'window', name: 'Demo', testid: null, target: 'Demo', unique: true, matches: 1, suggested: 'demo' },
      { id: 2, parent: 1, depth: 1, role: 'button', name: 'Save', testid: 'SaveButton', target: 'Save', unique: true, matches: 1, suggested: 'save' },
      { id: 3, parent: 1, depth: 1, role: 'button', name: 'OK', testid: null, target: 'OK', unique: false, matches: 2, suggested: 'ok' },
    ];
    const scan = { schema: 'testing-scan/1', engine: 'desktop', app: 'demo', url: null, size: { cols: 1280, rows: 800 }, scanned_at: '2026-12-07T10:00:00Z', elements, problems: [] };
    await route.fulfill({ json: { schema: 1, kind: 'hub.case-scan', key: 'beta.nvim', scan } });
  });
  await openEditor(page);
  await page.getByRole('button', { name: 'New module' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('demo-window');
  await page.getByRole('combobox', { name: 'Engine' }).selectOption('desktop');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('demo-window.module.json created.', ENGINE);

  await page.getByText('Take targets from a scan').click();
  // a window is read through an app: no address to give, and the app is needed
  await expect(page.getByRole('textbox', { name: /^Address/ })).toHaveCount(0);
  const app = page.getByRole('textbox', { name: 'App of .testing.lua', exact: true });
  await expect(app).toHaveAttribute('required', '');
  await expect(app).toHaveAccessibleDescription(/reads its window/);
  await expect(page.getByRole('button', { name: 'Scan', exact: true })).toBeDisabled();
  await expectAccessible(page, 'the scan of a window');
  await app.fill('demo');
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByText('Scan of demo (desktop), 3 elements.')).toBeVisible();
  expect(asked).toEqual([{ key: expect.any(String), app: 'demo', engine: 'desktop' }]);
  await page.getByRole('checkbox', { name: 'button Save' }).check();
  await expect(page.getByRole('checkbox', { name: 'button OK' })).toBeDisabled();
  await page.getByRole('button', { name: 'Add 1 targets to the module' }).click();
  // the target of a desktop step is the whole name of the element, as the scan gives it
  await expect(page.getByRole('textbox', { name: 'Target save' })).toHaveValue('Save');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('demo-window.module.json saved.', ENGINE);
  expect(read('demo-window.module.json')['targets']).toEqual({ save: 'Save' });
  rmSync(join(casesDir(), 'demo-window.module.json'));
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('a window that is open already: listed, scanned, and an element of it picked by pointing', async ({ page }) => {
  const seen = await watch(page);
  // The windows of this machine are nobody's business here, and pointing needs a person: the answers of the hub are
  // stood in for (crates/testing-hub/tests/engine.rs reads a real window), and what the page asks is kept.
  const asked: unknown[] = [];
  await page.route('**/api/testing/cases/windows?*', async (route) => {
    const windows = [
      { id: '7:42', title: 'Notes', program: 'notes.exe', minimized: false },
      { id: '9:11', title: 'Mail', program: 'mail.exe', minimized: true },
    ];
    await route.fulfill({ json: { schema: 1, kind: 'hub.case-windows', key: 'beta.nvim', windows } });
  });
  let pointed: { picked: number | null; pick_end: string } = { picked: 2, pick_end: 'taken' };
  await page.route('**/api/testing/cases/scan', async (route) => {
    const body = route.request().postDataJSON() as { pick: boolean };
    asked.push(body);
    const elements = [
      { id: 1, parent: null, depth: 0, role: 'window', name: 'Notes', testid: null, target: 'Notes', unique: true, matches: 1, suggested: 'notes' },
      { id: 2, parent: 1, depth: 1, role: 'button', name: 'Save', testid: 'SaveButton', target: 'Save', unique: true, matches: 1, suggested: 'save' },
      { id: 3, parent: 1, depth: 1, role: 'button', name: 'OK', testid: null, target: 'OK', unique: false, matches: 2, suggested: 'ok' },
    ];
    const scan = { schema: 'testing-scan/1', engine: 'desktop', app: null, url: 'Notes', size: { cols: 640, rows: 480 }, scanned_at: '2026-12-29T10:00:00Z', elements, problems: [], ...(body.pick ? pointed : {}) };
    await route.fulfill({ json: { schema: 1, kind: 'hub.case-scan', key: 'beta.nvim', scan } });
  });
  await openEditor(page);
  await page.getByRole('button', { name: 'New module' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('open-window');
  await page.getByRole('combobox', { name: 'Engine' }).selectOption('desktop');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('open-window.module.json created.', ENGINE);

  await page.getByText('Take targets from a scan').click();
  await page.getByRole('button', { name: 'List the open windows' }).click();
  await expect(page.getByText('2 windows are open.')).toBeVisible();
  const notes = page.getByRole('radio', { name: 'Notes' });
  await expect(notes).toHaveAccessibleDescription('notes.exe');
  await expect(page.getByRole('radio', { name: 'Mail' })).toBeDisabled();
  await expect(page.getByRole('radio', { name: 'Mail' })).toHaveAccessibleDescription(/Minimized: show it first/);
  await expect(page.getByRole('button', { name: 'Scan the window' })).toBeDisabled();
  await notes.check();
  await expectAccessible(page, 'the open windows');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'the open windows (dark)');

  await page.getByRole('button', { name: 'Scan the window' }).click();
  await expect(page.getByText('Scanned: 3 elements.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'button Save' })).not.toBeChecked();
  // the person pointed at the button Save: it is picked and marked, only its name and the adding are left
  await page.getByRole('button', { name: 'Point at an element' }).click();
  await expect(page.getByText('You pointed at button “Save”. It is picked: name it and add it.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'button Save' })).toBeChecked();
  await expect(page.getByText('pointed at', { exact: true })).toHaveCount(1);
  // an element no target finds alone cannot be picked, and an end without an element says so
  pointed = { picked: 3, pick_end: 'taken' };
  await page.getByRole('button', { name: 'Point at an element' }).click();
  await expect(page.getByText('You pointed at button “OK”, but it cannot be picked: no target finds it alone.')).toBeVisible();
  pointed = { picked: null, pick_end: 'timeout' };
  await page.getByRole('button', { name: 'Point at an element' }).click();
  await expect(page.getByText('The time to point is over. The 3 elements of the window are listed.')).toBeVisible();
  const key = expect.any(String) as unknown;
  expect(asked).toEqual([false, true, true, true].map((pick) => ({ key, window: '7:42', pick })));

  pointed = { picked: 2, pick_end: 'taken' };
  await page.getByRole('button', { name: 'Point at an element' }).click();
  await expect(page.getByRole('checkbox', { name: 'button Save' })).toBeChecked();
  await expectAccessible(page, 'an element pointed at (dark)');
  await page.getByRole('button', { name: 'Add 1 targets to the module' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('open-window.module.json saved.', ENGINE);
  expect(read('open-window.module.json')['targets']).toEqual({ save: 'Save' });
  rmSync(join(casesDir(), 'open-window.module.json'));
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

test('the engine scans a page for a module; a case on the picked target runs green with testing sheets run', async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await page.getByRole('button', { name: 'New module' }).click();
  await page.getByRole('textbox', { name: /^Id/ }).fill('hub-page');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(said(page)).toContainText('hub-page.module.json created.', ENGINE);

  // the hub's own page, as a browser without a session sees it: the engine opens it and writes its tree
  await page.getByText('Take targets from a scan').click();
  await page.getByRole('textbox', { name: /^Address/ }).fill(`${origin()}/`);
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByText(`Scan of ${origin()}/ (browser)`)).toBeVisible(ENGINE);
  await page.getByRole('searchbox', { name: 'Filter by role, name or test id' }).fill('status');
  const status = page.getByRole('checkbox', { name: /^status/ });
  await expect(status).toHaveCount(1);
  await status.check();
  // the engine suggests a name from the text of the element (in the language of its browser): given here
  const name = page.getByRole('textbox', { name: /^Name of the target for status/ });
  await expect(name).not.toHaveValue('');
  await name.fill('status');
  await page.getByRole('button', { name: 'Add 1 targets to the module' }).click();
  await expect(page.getByText('1 targets added to the draft. Save to keep them.')).toBeVisible();
  await expect(page.getByText('The core finds no problem.')).toBeVisible(ENGINE);
  await expectAccessible(page, 'a scan by the engine');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('hub-page.module.json saved.', ENGINE);
  // the target the scan found for the element, whichever it is (a role, a test id, a text)
  expect((read('hub-page.module.json')['targets'] as Record<string, unknown>)['status']).toBeTruthy();

  // a case that waits for the picked element of the page: its target finds it in a run as in the scan
  const steps = [{ open: `${origin()}/` }, { wait: { module: 'hub-page', target: 'status' } }];
  const made = { schema: 'testing-case/1', kind: 'case', id: 'scanned-hub', title: 'The scanned status', engine: 'browser', steps };
  writeFileSync(join(casesDir(), 'scanned-hub.case.json'), `${JSON.stringify(made, null, 2)}\n`);
  const run = runSheet(join(state().root, 'repos', 'beta.nvim'), 'scanned-hub');
  expect(run.status, run.output).toBe(0);
  const sheets = run.result?.['sheets'] as { status?: string }[] | undefined;
  expect(sheets?.map((s) => s.status), run.output).toEqual(['pass']);
  // gone again, for the tests after this one
  rmSync(join(casesDir(), 'scanned-hub.case.json'));
  rmSync(join(casesDir(), 'hub-page.module.json'));
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a module dropped in before the editor has read the modules is taken once it has, and is never said to be missing', async ({ page }) => {
  const seen = await watch(page);
  // the module login answers only when the test says so: the case sign-in, which uses it, is open before
  let answer = (): void => {};
  const late = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/testing/cases/file?*', async (route) => {
    if (route.request().method() !== 'GET' || !route.request().url().includes('login.module.json')) return route.fallback();
    await late;
    return route.fallback();
  });
  // the tree and the whole table in the window: Chrome starts no drag onto a target it has to scroll into view (the
  // head of sign-in is open; its empty rare fields are folded)
  await page.setViewportSize({ width: 1300, height: 2000 });
  await openEditor(page);
  await item(page, /^sign-in/).click();
  const table = page.getByRole('group', { name: /^Steps \(\d+\)$/ });
  await expect(table).toBeVisible(ENGINE);
  const before = Number(/\((\d+)\)/.exec((await table.getAttribute('aria-label')) ?? '')?.[1]);
  expect(before).toBeGreaterThan(0);
  // while it is read, the head names the module and does not call it missing
  await expect(page.getByRole('row', { name: 'Module login', exact: true }).first()).toBeVisible();
  await expect(page.getByText('Module login: there is no such module')).toHaveCount(0);
  await item(page, /^login/).dragTo(table);
  answer();
  await expect(page.getByRole('group', { name: `Steps (${before + 1})` })).toBeVisible(ENGINE);
  await expect(page.getByText('The module login has no target yet.')).toHaveCount(0);
  await expect(page.getByText('Module login: there is no such module')).toHaveCount(0);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a case with a step that is no object shows what the core says, and the page stays whole', async ({ page }) => {
  const seen = await watch(page);
  // The core reads such a file with the problem "a step is an object"; the answer of the real hub is stood in for, so
  // the folder of the other tests stays as it is.
  await page.route('**/api/testing/cases/file?*', async (route) => {
    if (route.request().method() !== 'GET' || !route.request().url().includes('float.case.json')) return route.fallback();
    const response = await route.fetch();
    const doc = (await response.json()) as { doc: Record<string, unknown>; problems: unknown[] };
    doc.doc['steps'] = ['open x', null];
    doc.problems = [{ at: 'steps[1]', message: 'a step is an object' }];
    await route.fulfill({ response, json: doc });
  });
  await openEditor(page);
  await item(page, /^float/).click();
  await expect(page.getByRole('heading', { name: /float\.case\.json/ })).toBeVisible(ENGINE);
  await expect(page.getByRole('alert')).toHaveText('Step 1 is no object: the table cannot show the steps. Mend the file as the core says.');
  await expect(page.getByText('a step is an object')).toBeVisible();
  await expect(page.locator('table.steps')).toHaveCount(0);
  // the editor still works: another file opens
  await item(page, /^sign-in/).click();
  await expect(page.locator('table.steps')).toBeVisible(ENGINE);
  await expectAccessible(page, 'a case with a step that is no object');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a case names a feature of the catalog, and is written once as a hand-written sheet by the engine', async ({ page }) => {
  const seen = await watch(page);
  const sheets = join(casesDir(), '..', 'sheets');
  const made = !existsSync(sheets);
  if (made) mkdirSync(sheets);
  const [catalog, sheet] = [join(sheets, 'features.lua'), join(sheets, 'handed.sheet.lua')];
  try {
    expect(existsSync(catalog)).toBe(false);
    writeFileSync(catalog, "return { { id = 'sum', title = 'Adds two numbers' } }\n");
    const doc = { schema: 'testing-case/1', kind: 'case', id: 'handed', title: 'Handed over', feature: 'gone', engine: 'rpc', steps: [{ lua: 'vim.g.a = 1' }, { expect: 'vim.g.a == 1' }] };
    writeFileSync(join(casesDir(), 'handed.case.json'), JSON.stringify(doc));
    await openEditor(page);
    await item(page, /^handed/).click();
    const feature = page.getByRole('combobox', { name: 'Feature', exact: true });
    // the choices of the catalog, and what the file says though the catalog does not know it
    await expect(feature).toHaveValue('gone', ENGINE);
    await expect(feature.getByRole('option')).toHaveText(['—', 'sum: Adds two numbers', 'gone (not in the catalog)']);
    await feature.selectOption('sum');
    const write = page.getByRole('button', { name: 'Write as .sheet.lua' });
    // the sheet is of the file, so the draft is saved first
    await expect(write).toBeDisabled();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(write).toBeEnabled(ENGINE);
    expect(read('handed.case.json')['feature']).toBe('sum');
    await write.click();
    await expect(page.getByText('Written as TESTS/sheets/handed.sheet.lua.')).toBeVisible(ENGINE);
    expect(readFileSync(sheet, 'utf8')).toContain('feature = "sum"');
    await expectAccessible(page);
    // a sheet that is there stays as it is
    writeFileSync(sheet, '-- mine\n');
    await write.click();
    await expect(page.getByText(/^Not written: .*handed\.sheet\.lua exists/)).toBeVisible(ENGINE);
    expect(readFileSync(sheet, 'utf8')).toBe('-- mine\n');
  } finally {
    rmSync(catalog, { force: true });
    rmSync(sheet, { force: true });
    if (made) rmdirSync(sheets);
  }
  // the refused write is a 422, which the browser writes to the console by itself
  expect(seen.errors.filter((e) => !e.includes('422'))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
