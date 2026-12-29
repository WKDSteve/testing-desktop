import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { focusOutside } from './focus';
import { STATE } from './global';
import { menuTab, submenu } from './menu';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The submenu Export of the tab View against the real hub: the overview and a repository's page saved as CSV and JSON
// (a download), copied (the clipboard, and the text to select when the browser refuses it) and printed (the browser's
// dialog, stubbed here; the print rules hide the bar). What the texts hold is src/lib/exportView.ts (unit tests); here
// the pointer, the keyboard and both colour schemes.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

declare global {
  interface Window {
    __copied: string[];
    __printed: number;
  }
}

/** The page of the hub, the clipboard written into a list (the test may not read it) or refused, the print counted. */
async function open(page: Page, clipboard: 'take' | 'refuse' = 'take'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await watchViolations(page);
  await page.addInitScript(
    ([t, how]) => {
      sessionStorage.setItem('testing-desktop.session', t);
      window.__copied = [];
      window.__printed = 0;
      Object.defineProperty(navigator.clipboard, 'writeText', {
        value: (text: string) => (how === 'take' ? (window.__copied.push(text), Promise.resolve()) : Promise.reject(new DOMException('no', 'NotAllowedError'))),
      });
      window.print = () => void (window.__printed += 1);
    },
    [token(), clipboard] as const,
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  return errors;
}

const exportMenu = (page: Page) => page.getByRole('menu', { name: /^Export/ });

test('the pointer saves and copies the overview, as the overview shows it', async ({ page }) => {
  const errors = await open(page);
  await menuTab(page, 'View').click();
  await submenu(page, 'Export').hover();
  const menu = exportMenu(page);
  await expect(menu.getByText('Export of: All repositories')).toBeVisible();
  for (const name of ['Save', 'Copy', 'Print']) await expect(menu.getByRole('group', { name, exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await menu.getByRole('menuitem', { name: 'Save as CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('testing-overview.csv');
  const csv = readFileSync(await file.path(), 'utf8');
  expect(csv.split('\r\n')[0]).toBe('repo,local,failed,ci_ubuntu,ci_windows,ci_macos,ci_run');
  expect(csv.split('\r\n')).toHaveLength(5);

  // what the filter shows, nothing more
  await page.getByRole('searchbox').fill('beta');
  await menuTab(page, 'View').click();
  await submenu(page, 'Export').click();
  await exportMenu(page).getByRole('menuitem', { name: 'Copy as JSON' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Copied.' })).toBeVisible();
  const copied = await page.evaluate(() => window.__copied);
  expect(copied).toHaveLength(1);
  const json = JSON.parse(copied[0] ?? '') as { view: string; repos: { name: string }[] };
  expect(json.view).toBe('overview');
  expect(json.repos.map((r) => r.name)).toEqual(['beta.nvim']);
  expect(errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the keyboard saves a repository page as JSON and prints it without the bar', async ({ page }) => {
  const errors = await open(page);
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  // the heading comes from the fleet at once; the export waits for the repository's own document
  await expect(page.getByRole('heading', { name: 'Red cases' })).toBeVisible(ENGINE);
  // the menu opens with the first view focused; the submenu Export comes after the runs
  const overview = page.getByRole('menuitemradio', { name: 'All repositories', exact: true });
  await menuTab(page, 'View').focus();
  await page.keyboard.press('ArrowDown');
  await expect(overview).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'Machines', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(submenu(page, 'Runs and release')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(submenu(page, 'Export')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const menu = exportMenu(page);
  await expect(menu.getByText('Export of: alpha.nvim')).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Save as CSV' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Save as JSON' })).toBeFocused();
  const download = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const file = await download;
  expect(file.suggestedFilename()).toBe('alpha.nvim.json');
  const doc = JSON.parse(readFileSync(await file.path(), 'utf8')) as { repo: string; cases: unknown[]; cases_red: number };
  expect(doc.repo).toBe('alpha.nvim');
  expect(doc.cases.length).toBe(doc.cases_red);

  await menuTab(page, 'View').focus();
  await page.keyboard.press('ArrowDown');
  await expect(overview).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'Machines', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(submenu(page, 'Runs and release')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(submenu(page, 'Export')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(menu.getByRole('menuitem', { name: 'Save as CSV' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Print the view…' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('menubar')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  await expect(page.getByRole('menubar')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a copy the browser refuses shows the text to select, and Esc closes it', async ({ page }) => {
  const errors = await open(page, 'refuse');
  await menuTab(page, 'View').click();
  await submenu(page, 'Export').click();
  await exportMenu(page).getByRole('menuitem', { name: 'Copy as CSV' }).click();
  const box = page.getByRole('dialog', { name: 'All repositories as CSV' });
  await expect(box).toBeVisible();
  await expect(box.getByLabel('All repositories as CSV')).toContainText('repo,local,failed');
  await expect(box.getByRole('button', { name: 'Close' })).toBeFocused();
  await expectAccessible(page, 'the text of a refused copy');
  expect(await focusOutside(page, 'dialog[open]')).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  // the menu that opened it is closed: the focus is on its tab, not lost to the page
  await expect(menuTab(page, 'View')).toBeFocused();
  expect(errors).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the submenu Export is accessible in ${scheme}`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    await menuTab(page, 'View').click();
    await submenu(page, 'Export').click();
    await expect(exportMenu(page)).toBeVisible();
    await expectAccessible(page, `the submenu Export in ${scheme}`);
    await testInfo.attach(`export-${scheme}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}
