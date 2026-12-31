import { readFileSync } from 'node:fs';
import { expect, isMachineFault, test } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { focusOutside } from './focus';
import { STATE } from './global';
import { origin, pairingLink } from './hub';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The CI state of commits another app names with a link (`testing-desktop open --commits`, from tasks-desktop). The
// answers of `ci/commit` are stood in for (they need GitHub); the hub's side is in crates/testing-hub/tests/it/routes.rs.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const config = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { config: string }).config;
const RUN = 'https://github.com/WKDSteve/alpha.nvim/actions/runs/7';

test('a link shows the CI state of the commits it names, asks once for each, and closing it leaves the page', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await watchViolations(page);
  const asked: string[] = [];
  await page.route('**/api/testing/ci/commit?*', (route) => {
    const sha = new URL(route.request().url()).searchParams.get('sha') ?? '';
    asked.push(sha);
    const ci = (state: string, more: object = {}) => ({ status: 'ok', ci: { state, sha, url: RUN, guard: null, os: { ubuntu: state, windows: null, macos: null }, ...more } });
    const answers: Record<string, object> = {
      '1111111': ci('success'),
      '2222222': ci('failure'),
      '3333333': ci('failure', { guard: 'refused' }),
      '4444444': ci('no_run', { url: null, os: {} }),
      '5555555': { status: 'unknown_commit', ci: null },
    };
    return route.fulfill({ json: { schema: 1, kind: 'hub.commit-ci', ...answers[sha] } });
  });

  const names = ['1111111', '2222222', '3333333', '4444444', '5555555'].map((sha) => `alpha.nvim:${sha}`);
  await page.goto(`${pairingLink(config())}&commits=${[...names, 'runtime-analysis.nvim:6666666'].join(',')}`);
  const box = page.getByRole('dialog', { name: 'CI state of these commits' });
  await expect(box.getByRole('status')).toHaveText('All 6 read.', ENGINE);
  const row = (sha: string) => box.getByRole('row').filter({ hasText: sha });
  await expect(row('1111111').getByRole('link', { name: 'green' })).toHaveAttribute('href', RUN);
  await expect(row('2222222').getByRole('link', { name: 'red' })).toBeVisible();
  await expect(row('3333333')).toContainText('refused by the runner guard');
  await expect(row('4444444')).toContainText('no run for this commit');
  await expect(row('4444444').getByRole('link')).toHaveCount(0);
  await expect(row('5555555')).toContainText('The checkout does not know this commit.');
  await expect(row('6666666')).toContainText('not in the fleet');
  expect(asked.sort()).toEqual(['1111111', '2222222', '3333333', '4444444', '5555555']);
  expect(await focusOutside(page, 'dialog[open]')).toEqual([]);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `commits (${colorScheme})`);
    await testInfo.attach(`commits-${colorScheme}`, { body: await page.screenshot(), contentType: 'image/png' });
  }

  // At the width of a phone a name with a hyphen stays on one line (a range over the text has one rect per line).
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  const lines = await row('6666666').getByRole('rowheader').evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
  expect(lines).toBe(1);
  if (size) await page.setViewportSize(size);

  await box.getByRole('button', { name: 'Read again' }).click();
  await expect.poll(() => asked.length).toBe(10);
  await expect(box.getByRole('button', { name: 'Read again' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  // a link pasted into the open tab shows its commits; one of another form shows nothing
  await page.evaluate(() => (window.location.hash = 'commits=alpha.nvim:1111111'));
  await expect(box.getByRole('status')).toHaveText('All 1 read.');
  await box.getByRole('button', { name: 'Close' }).click();
  await page.evaluate(() => (window.location.hash = 'commits=alpha.nvim:xyz'));
  await expect.poll(() => new URL(page.url()).hash).toBe('');
  await expect(box).toHaveCount(0);
  expect(new URL(page.url()).origin).toBe(origin());
  expect(errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
