import { readFileSync } from 'node:fs';
import { expect, isMachineFault, test, type Page } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { chooseView } from './menu';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The mode of the runner guard on the fleet, the page of a repository and the release assistant. The mode depends on
// GitHub and on the list of this machine, so the hub's answers are stood in for (`page.route`); what the hub asks of the
// engine for them is `crates/testing-hub/tests/it/release.rs`.

test.use({ locale: 'en-US' });
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const API = '/api/testing';
const SOLO = 'fixture-owner/beta.nvim';
const LOST = 'fixture-owner/alpha.nvim';
const ENDED = { by: ['pull_request'], day: '2027-01-15' };
const WHY = 'a pull request by somebody else (2027-01-15)';
const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

/** The fleet of the real hub with a repository on GitHub behind two rows, and the guard's answers for both. */
async function standIn(page: Page): Promise<string[]> {
  const changes: string[] = [];
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const remote = (repo: string, state: string) => ({
    repo,
    state,
    sha: '2'.repeat(40),
    run: null,
    os: { ubuntu: null, windows: { state, url: null }, macos: null },
  });
  const known: Record<string, unknown> = { 'beta.nvim': remote(SOLO, 'failure'), 'alpha.nvim': remote(LOST, 'success') };
  type Row = { name: string; ci_remote: unknown };
  const withRemote = (row: Row): Row => (row.name in known ? { ...row, ci_remote: known[row.name] } : row);
  await page.route(`**${API}/fleet`, async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), 'if-none-match': '' } });
    const doc = (await response.json()) as { repos: Row[] };
    return route.fulfill(json({ ...doc, repos: doc.repos.map(withRemote) }));
  });
  await page.route(`**${API}/repo?**`, async (route) => {
    const response = await route.fetch();
    const doc = (await response.json()) as { repo: Row };
    return route.fulfill(json({ ...doc, repo: withRemote(doc.repo) }));
  });
  const rows = [
    { name: SOLO, listed: false, mode: null, guard: 'solo', flipped: null, reviewed: 0, ci: 'failure', red: true },
    { name: LOST, listed: true, mode: 'auto', guard: 'auto', flipped: ENDED, reviewed: 2, ci: 'success', red: false },
  ];
  await page.route(`**${API}/guard`, (route) => route.fulfill(json({ schema: 1, kind: 'hub.guard', exit: 0, problem: null, list: 'read', repos: rows })));
  await page.route(`**${API}/release/repos`, (route) => route.fulfill(json({ schema: 1, kind: 'hub.release.repos', exit: 0, problem: null, repos: rows })));
  page.on('request', (r) => {
    if (r.method() !== 'GET') changes.push(`${r.method()} ${r.url()}`);
  });
  return changes;
}

test('the fleet, a repository and the assistant show how the runner guard treats it, and change nothing', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !isMachineFault(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await watchViolations(page);
  const changes = await standIn(page);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');

  // The fleet: a column of its own, each word with its sentence.
  await expect(page.getByRole('columnheader', { name: 'Runner guard' })).toBeVisible(ENGINE);
  const cell = (name: RegExp) => page.getByRole('row', { name }).getByRole('cell').last();
  await expect(cell(/beta\.nvim/)).toContainText('solo');
  await expect(cell(/beta\.nvim/)).toContainText('your pushes run on the self-hosted runner without a release');
  await expect(cell(/alpha\.nvim/)).toContainText('guarded, solo ended');
  await expect(cell(/alpha\.nvim/)).toContainText(`Solo mode ended by itself: ${WHY}.`);
  await expectAccessible(page, 'the fleet with the guard');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'the fleet with the guard (dark)');
  await info.attach('fleet', { body: await page.screenshot(), contentType: 'image/png' });

  // The page of a repository that lost solo mode: the reason and the day.
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'Runner guard' })).toBeVisible(ENGINE);
  await expect(page.getByText(`Solo mode ended by itself: ${WHY}. \`testing ci trust --list\` in a terminal says who.`)).toBeVisible();
  await expectAccessible(page, 'a repository that lost solo mode');
  await page.getByRole('heading', { name: 'Runner guard' }).scrollIntoViewIfNeeded();
  await info.attach('lost', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: /All repositories/ }).click();

  // One in solo mode with a red CI: no command to release, and why.
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'Refused by the runner guard?' })).toBeVisible(ENGINE);
  await expect(page.getByText('This repository is in solo mode: your pushes run without a release.')).toBeVisible();
  await expect(page.getByLabel('The command that releases this commit')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Release a commit…' })).toHaveCount(0);
  await page.getByRole('button', { name: /All repositories/ }).click();

  // The assistant names it and does not offer it.
  await chooseView(page, 'Release a commit for the runner…');
  await expect(page.getByRole('button', { name: new RegExp(LOST) })).toBeEnabled();
  await expect(page.getByText('solo mode: your pushes run without a release, so there is nothing to release.')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(SOLO) })).toHaveCount(0);
  await expectAccessible(page, 'the assistant with a repository in solo mode');
  await info.attach('assistant', { body: await page.screenshot(), contentType: 'image/png' });

  expect(changes).toEqual([]);
  expect(errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
