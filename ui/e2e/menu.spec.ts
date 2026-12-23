import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { menuTab, submenu } from './menu';
import { ENGINE_TEST_TIMEOUT } from './patience';

// The menu bar after the pattern of tasks-desktop against the real hub: View holds the views only (the overview flat,
// the stepped run and the release in the submenu Runs and release) and names the view shown; Options holds the switch
// of the display, the start with the login and reading again. Which view is where is src/lib/viewTabMenu.ts (unit
// tests); here the keyboard, the pointer, a narrow window and both colour schemes.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await watchViolations(page);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  return errors;
}

test('View holds the views only and names the one shown; Options holds the display, the behavior and the page', async ({ page }) => {
  const errors = await open(page);
  await expect(page.getByRole('menubar').getByRole('menuitem')).toHaveCount(3);
  for (const name of ['Options', 'Help']) await expect(menuTab(page, name)).toHaveAccessibleName(name);
  await expect(menuTab(page, 'View')).toHaveAccessibleName('View, current: All repositories');

  await menuTab(page, 'View').click();
  const view = page.getByRole('menu', { name: /^View/ });
  await expect(view.getByRole('group', { name: 'Daily' })).toBeVisible();
  await expect(view.getByRole('menuitemradio', { name: 'All repositories', exact: true })).toHaveAttribute('aria-checked', 'true');
  // No switch and no action beside the views: they are in Options.
  await expect(view.getByRole('menuitemcheckbox')).toHaveCount(0);
  await expect(view.getByRole('menuitem', { name: 'Read again' })).toHaveCount(0);
  await expect(submenu(page, 'Runs and release')).toBeVisible();
  await page.keyboard.press('Escape');

  await menuTab(page, 'Options').click();
  const options = page.getByRole('menu', { name: 'Options' });
  await expect(options.getByRole('group', { name: 'Appearance' }).getByRole('menuitemcheckbox', { name: 'Only red' })).toBeVisible();
  await expect(options.getByRole('group', { name: 'Page' }).getByRole('menuitem', { name: 'Read again' })).toBeVisible();
  // The start with the login moved here from Help (it is not switched: that would change this machine's login).
  await expect(options.getByRole('group', { name: 'Behavior' }).getByRole('menuitemcheckbox', { name: 'Start with the login' })).toBeVisible();
  await page.keyboard.press('Escape');
  await menuTab(page, 'Help').click();
  await expect(page.getByRole('menu', { name: 'Help' }).getByRole('menuitemcheckbox', { name: 'Start with the login' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await menuTab(page, 'Options').click();
  await options.getByRole('menuitemcheckbox', { name: 'Only red' }).click();
  await expect(page.getByRole('rowheader')).toHaveText(['alpha.nvim', 'hostile.nvim']);
  await menuTab(page, 'Options').click();
  await options.getByRole('menuitemcheckbox', { name: 'Only red' }).click();
  await expect(page.getByRole('rowheader')).toHaveCount(3);

  // A repository's page is none of the views: the tab has no dot then.
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible();
  await expect(menuTab(page, 'View')).toHaveAccessibleName('View');
  expect(errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the submenu opens with the keys, a view is chosen with Enter, and tab and submenu name it', async ({ page }) => {
  const errors = await open(page);
  await menuTab(page, 'View').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'All repositories', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'Machines', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(submenu(page, 'Runs and release')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const runs = page.getByRole('menu', { name: /^Runs and release/ });
  await expect(runs.getByRole('menuitemradio', { name: 'Step by step' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(runs.getByRole('menuitemradio', { name: 'Release a commit for the runner…' })).toBeFocused();
  // Left goes back to the item of the submenu, Right in again.
  await page.keyboard.press('ArrowLeft');
  await expect(submenu(page, 'Runs and release')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Release a commit for the runner', level: 1 })).toBeVisible();
  await expect(menuTab(page, 'View')).toHaveAccessibleName('View, current: Release a commit for the runner…');
  await menuTab(page, 'View').click();
  await expect(submenu(page, 'Runs and release')).toHaveAccessibleName('Runs and release, current: Release a commit for the runner…');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('the pointer opens the submenu beside the menu and chooses the stepped run', async ({ page }) => {
  const errors = await open(page);
  await menuTab(page, 'View').click();
  await submenu(page, 'Runs and release').hover();
  const runs = page.getByRole('menu', { name: /^Runs and release/ });
  await expect(runs).toBeVisible();
  // Beside the menu, not over it.
  const item = await submenu(page, 'Runs and release').boundingBox();
  const list = await runs.boundingBox();
  expect(item && list && list.x >= item.x + item.width - 2).toBe(true);
  await runs.getByRole('menuitemradio', { name: 'Step by step' }).click();
  await expect(menuTab(page, 'View')).toHaveAccessibleName('View, current: Step by step');
  expect(errors).toEqual([]);
});

test('in a narrow window the submenu folds open inside the menu and stays in the window', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  const errors = await open(page);
  await menuTab(page, 'View').click();
  await submenu(page, 'Runs and release').click();
  const step = page.getByRole('menuitemradio', { name: 'Step by step' });
  await expect(step).toBeVisible();
  const box = await step.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
  await step.click();
  await expect(menuTab(page, 'View')).toHaveAccessibleName('View, current: Step by step');
  expect(errors).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the tabs View and Options with the open submenu are accessible in ${scheme}`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    await menuTab(page, 'View').click();
    await submenu(page, 'Runs and release').click();
    await expect(page.getByRole('menu', { name: /^Runs and release/ })).toBeVisible();
    await expect.poll(async () => (await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await testInfo.attach(`view-${scheme}`, { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await menuTab(page, 'Options').click();
    await expectAccessible(page, `the menu Options in ${scheme}`);
    await testInfo.attach(`options-${scheme}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}
