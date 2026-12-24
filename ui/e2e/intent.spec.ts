import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// "Make a task" at a finding of a red run, against the real hub and the real engine: the page makes an intent
// `wkd-intent/1` (`tasks.new`) of the finding as the engine wrote it and puts it on the clipboard for tasks-desktop
// ("Paste an intent"). It sends nothing and writes nothing; what the document holds is src/lib/intent.ts (unit tests
// against the golden example of appkit). Here: the button, what the page says after it, and a clipboard that refuses.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

declare global {
  interface Window {
    __copied: string[];
  }
}

/** The findings of alpha.nvim on the hub's page, the clipboard written into a list (the test may not read it) or refused. */
async function findings(page: Page, clipboard: 'take' | 'refuse'): Promise<{ errors: string[]; asked: string[] }> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  // every request of the page that is no read: the hand-over must make none
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET') asked.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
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

test('a finding of a red run is handed to tasks-desktop as an intent on the clipboard', async ({ page }) => {
  const { errors, asked } = await findings(page, 'take');
  const first = page.locator('ul.findings > li').first();
  const title = (await first.locator('.case-head strong').innerText()).trim();
  const said = first.getByRole('status');
  await expect(said).toBeEmpty();
  // by the keyboard: the button is reached and pressed like any other
  const button = first.getByRole('button', { name: 'Make a task…' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(said).toContainText('Copied.');
  await expect(said).toContainText('Paste an intent');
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

test('a clipboard that refuses leaves the intent on the page to be copied by hand', async ({ page }) => {
  // dark here, light above: the button and the box are held to their contrast in both
  await page.emulateMedia({ colorScheme: 'dark' });
  const { errors, asked } = await findings(page, 'refuse');
  const first = page.locator('ul.findings > li').first();
  await first.getByRole('button', { name: 'Make a task…' }).click();
  await expect(first.getByRole('status')).toContainText('refused the clipboard');
  const text = first.getByLabel('The intent for tasks-desktop');
  await expect(text).toBeVisible();
  expect(JSON.parse(await text.innerText())).toMatchObject({ schema: 'wkd-intent/1', action: 'tasks.new' });
  // the box scrolls: the keyboard reaches it
  await expect(text).toHaveAttribute('tabindex', '0');
  expect(asked).toEqual([]);
  await expectAccessible(page, 'the intent shown for a clipboard that refuses');
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
