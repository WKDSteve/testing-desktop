import { readFileSync } from 'node:fs';
import { expect, isMachineFault, test, type Page } from './fixture';
import { STATE } from './global';
import { origin } from './hub';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The place of the page in its address (src/lib/address.ts), against the real hub and the real history of the browser:
// a place is an entry, a reload opens it again, Back and Forward lead through the places, and an address the page has
// no place for opens the overview without a word.

test.use({ locale: 'en-US' });

test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;
const hash = (page: Page): string => new URL(page.url()).hash;

async function open(page: Page, at: string): Promise<{ errors: string[] }> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto(at);
  return { errors };
}

async function alphaKey(page: Page): Promise<string> {
  const r = await page.request.get(`${origin()}/api/testing/fleet`, { headers: { Authorization: `Bearer ${token()}` } });
  const doc = (await r.json()) as { repos: { name: string; key: string }[] };
  return doc.repos.find((repo) => repo.name === 'alpha.nvim')?.key ?? '';
}

test('a repository and a view are in the address: a reload opens them again, Back and Forward lead through them', async ({ page }) => {
  const key = await alphaKey(page);
  const { errors } = await open(page, '/');
  const overview = page.getByRole('heading', { name: 'Repositories' });
  const repo = page.getByRole('heading', { name: 'alpha.nvim' });
  await expect(overview).toBeVisible(ENGINE);
  expect(hash(page)).toBe('');
  const before = await page.evaluate(() => history.length);

  await page.getByRole('button', { name: 'alpha.nvim', exact: true }).click();
  await expect(repo).toBeVisible(ENGINE);
  await expect.poll(() => hash(page)).toBe(`#repo=${key}`);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Step by step');
  await page.keyboard.press('Enter');
  const step = page.getByRole('button', { name: /← / });
  await expect(step).toBeVisible();
  await expect.poll(() => hash(page)).toBe(`#view=step&repo=${key}`);
  expect(await page.evaluate(() => history.length)).toBe(before + 2);

  await page.reload();
  await expect(step).toBeVisible(ENGINE);
  expect(hash(page)).toBe(`#view=step&repo=${key}`);
  await page.goBack();
  await expect(repo).toBeVisible(ENGINE);
  await page.goBack();
  await expect(overview).toBeVisible();
  expect(hash(page)).toBe('');
  await page.goForward();
  await expect(repo).toBeVisible(ENGINE);
  expect(hash(page)).toBe(`#repo=${key}`);
  // moving in the history made no entry
  expect(await page.evaluate(() => history.length)).toBe(before + 2);
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('an address the page has no place for opens the overview and is put right, at the start and in the open tab', async ({ page }) => {
  const { errors } = await open(page, '/#view=nope&repo=gone.nvim-000000000000&junk');
  const overview = page.getByRole('heading', { name: 'Repositories' });
  await expect(overview).toBeVisible(ENGINE);
  await expect.poll(() => hash(page)).toBe('');
  await page.getByRole('button', { name: 'alpha.nvim', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible(ENGINE);
  await page.evaluate(() => (window.location.hash = 'repo=%'));
  await expect(overview).toBeVisible();
  await expect.poll(() => hash(page)).toBe('');
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
