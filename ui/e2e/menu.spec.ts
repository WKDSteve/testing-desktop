import { readFileSync } from 'node:fs';
import { checkFrame } from 'appkit-ui/shell-check';
import { expect, test, type Page } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { chooseView, menuTab, statusField, submenu, viewTab } from './menu';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The frame of the page against the real hub: the views are tabs, the menus hold actions only, the options are a float
// over the page, and what lasts is in the status bar. In the three forms of the kit's shell and both colour schemes.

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

test('the views are tabs with an address, and a repository stands in the tab it is opened from', async ({ page }) => {
  const errors = await open(page);
  await expect(page.getByRole('tab')).toHaveText(['All repositories', 'Machines', 'Step by step', 'Release']);
  await expect(viewTab(page, 'All repositories')).toHaveAttribute('aria-selected', 'true');
  await chooseView(page, 'Release');
  await expect(page.getByRole('heading', { name: 'Release a commit for the runner', level: 1 })).toBeVisible();
  await expect(viewTab(page, 'Release')).toHaveAttribute('aria-selected', 'true');
  expect(new URL(page.url()).hash).toBe('#view=release');
  // the address of a tab is the one the page writes
  await expect(viewTab(page, 'Machines')).toHaveAttribute('href', '#view=machines');

  // by the keyboard: the arrows walk the tabs, Enter opens the one with the focus
  await viewTab(page, 'Release').focus();
  await page.keyboard.press('Home');
  await expect(viewTab(page, 'All repositories')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await page.goBack();
  await expect(viewTab(page, 'Release')).toHaveAttribute('aria-selected', 'true');
  await page.goForward();

  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible();
  await expect(viewTab(page, 'All repositories')).toHaveAttribute('aria-selected', 'true');
  await chooseView(page, 'All repositories');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  expect(errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the menus hold actions only, and the options stand over the page that shows what they change', async ({ page }) => {
  const errors = await open(page);
  await expect(page.getByRole('menubar').getByRole('menuitem')).toHaveText(['Actions', 'Help']);
  await menuTab(page, 'Actions').click();
  const actions = page.getByRole('menu', { name: 'Actions' });
  await expect(submenu(page, 'Export')).toBeVisible();
  await expect(actions.getByRole('menuitem', { name: 'Read again' })).toBeVisible();
  await expect(actions.getByRole('menuitemradio')).toHaveCount(0);
  await actions.getByRole('menuitem', { name: 'Options…' }).click();

  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
  // the start with the login is there; it is not switched: that would change this machine's login
  await expect(options.getByRole('checkbox', { name: 'Start with the login' })).toBeVisible();
  await options.getByRole('checkbox', { name: 'Only red' }).check();
  await expect(page.getByRole('rowheader')).toHaveText(['alpha.nvim', 'hostile.nvim']);
  await options.getByRole('checkbox', { name: 'Only red' }).uncheck();
  await expect(page.getByRole('rowheader')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(options).toBeHidden();
  // the rail opens them too
  await page.getByRole('navigation', { name: 'Areas' }).getByRole('button', { name: 'Options' }).click();
  await expect(options).toBeVisible();
  expect(errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the status bar says how the page stands with the hub, and what the engine is', async ({ page }) => {
  await open(page);
  await expect(statusField(page, 'hub')).toContainText('connected', ENGINE);
  await expect(statusField(page, 'engine')).toContainText('testing.nvim', ENGINE);
  await statusField(page, 'engine').getByRole('button').click();
  await expect(page.getByRole('group', { name: 'Engine' })).toContainText('Reads: state');
});

test('a view comes back where it was left, and a repository starts at its top', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 320 });
  await open(page);
  const main = page.locator('main');
  const top = (): Promise<number> => main.evaluate((el) => el.scrollTop);
  await main.evaluate((el) => el.scrollTo(0, 60));
  await expect.poll(top).toBe(60);
  await chooseView(page, 'Release');
  await expect.poll(top).toBe(0);
  await chooseView(page, 'All repositories');
  await expect.poll(top).toBe(60);
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible();
  await expect.poll(top).toBe(0);
});

test('the machines keep their heading while their board is loaded', async ({ page }) => {
  let go = (): void => undefined;
  const held = new Promise<void>((resolve) => (go = resolve));
  let asked = false;
  await page.route(/\/MachineBoard[^/]*\.js$/, async (route) => {
    asked = true;
    await held;
    await route.continue();
  });
  await open(page);
  await chooseView(page, 'Machines');
  await expect.poll(() => asked).toBe(true);
  await expect(page.getByRole('main').getByText('Reading the machines')).toBeVisible();
  await expectAccessible(page, 'the machines while their board is loaded');
  go();
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Machines' })).toBeVisible();
});

for (const [form, width, height] of [
  ['wide', 1280, 800],
  ['medium', 900, 700],
  ['narrow', 360, 700],
] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the frame is complete and accessible, ${form} and ${scheme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await open(page);
      await expect(statusField(page, 'hub')).toContainText('connected', ENGINE);
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('.kit-shell-frame')!).getPropertyValue('--shell-form').trim())).toBe(form);
      for (const view of ['All repositories', 'Machines', 'Step by step', 'Release']) {
        await chooseView(page, view);
        await expect(viewTab(page, view)).toHaveAttribute('aria-selected', 'true');
        expect(await page.evaluate(checkFrame), view).toEqual([]);
        await expectAccessible(page, `${view}, ${form}, ${scheme}`);
        // the content scrolls, the page does not
        expect(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, document.documentElement.scrollHeight <= innerHeight])).toEqual([true, true]);
        await testInfo.attach(`${form}-${scheme}-${view}`, { body: await page.screenshot(), contentType: 'image/png' });
      }
      await menuTab(page, 'Actions').click();
      await page.getByRole('menuitem', { name: 'Options…' }).click();
      const options = page.getByRole('dialog', { name: 'Options' });
      await expect(options).toBeVisible();
      const box = await options.boundingBox();
      expect(box !== null && box.x >= 0 && box.x + box.width <= width).toBe(true);
      await expectAccessible(page, `the options, ${form}, ${scheme}`);
      await testInfo.attach(`${form}-${scheme}-options`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
}
