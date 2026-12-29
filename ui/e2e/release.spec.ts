import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { origin } from './hub';
import { chooseView } from './menu';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';

// The release assistant for the runner guard, on the page of the real hub. Its first step is the real engine's (an
// empty list, no GitHub: nothing to release). The other steps need GitHub, so the hub's answers for them are stood in
// for here (`page.route`): what is tested is the page: that the way to the release leads through the review aid and
// the question, what it sends, the keyboard, and that it reads well in both colour schemes. What the hub asks of the
// engine for these routes is `crates/testing-hub/tests/it/release.rs`.

test.use({ locale: 'en-US' });

const S1 = '1'.repeat(40);
const S2 = '2'.repeat(40);
const RED = 'fixture-owner/beta.nvim';
const API = '/api/testing/release';

const token = (): string => (JSON.parse(readFileSync(STATE, 'utf8')) as { token: string }).token;

async function watch(page: Page): Promise<{ errors: string[]; foreign: string[] }> {
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on('console', (m) => {
    // The refusal of a release the test asks for is a 409 the browser reports; nothing else is expected.
    if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== origin()) foreign.push(r.url());
  });
  await watchViolations(page);
  return { errors, foreign };
}

interface Stand {
  /** The bodies of the POSTs to `release`. */
  released: unknown[];
  /** What was asked of the reading steps, path and query. */
  asked: string[];
}

/** The hub's answers of the assistant, as `crates/testing-hub/src/releasing.rs` gives them. */
async function standIn(page: Page, options: { refuse?: boolean; rerunFails?: boolean } = {}): Promise<Stand> {
  const stand: Stand = { released: [], asked: [] };
  let outcomeReads = 0;
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(`**${API}**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.headers()['authorization'] !== `Bearer ${token()}`) return route.fulfill(json({ error: { code: 'unauthorized', message: 'no session' } }, 401));
    if (request.method() === 'POST') {
      stand.released.push(request.postDataJSON());
      if (options.refuse) {
        return route.fulfill(json({ error: { code: 'not_shown', message: 'the review aid of this commit was not read just now (read release/show for it first)' } }, 409));
      }
      // The hub starts it and answers at once.
      return route.fulfill(json({ schema: 1, kind: 'hub.release.started', repo: RED, sha: S2 }, 202));
    }
    if (url.pathname === `${API}/outcome`) {
      outcomeReads += 1;
      // It runs for a moment: the first look finds it pending.
      if (outcomeReads === 1) return route.fulfill(json({ schema: 1, kind: 'hub.release.outcome', state: 'pending', repo: RED, sha: S2 }));
      const failed = options.rerunFails === true;
      return route.fulfill(
        json({
          schema: 1,
          kind: 'hub.release.outcome',
          state: 'done',
          repo: RED,
          sha: S2,
          exit: failed ? 3 : 0,
          problem: failed ? 're-run 72 failed: HTTP 403' : null,
          release: {
            already: false,
            recorded: true,
            reruns: [
              { id: 71, name: 'ci', was: 'failure', ok: true },
              ...(failed ? [{ id: 72, name: 'rolling', was: 'cancelled', ok: false, problem: 'HTTP 403' }] : []),
            ],
          },
        }),
      );
    }
    stand.asked.push(`${url.pathname.slice(API.length)}${url.search}`);
    // as the kit of the hub (`parse_query` of appkit-hub): a query value is plain text, an escape is refused
    if (url.search.includes('%')) {
      return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 'bad_query', message: 'a query value is not plain text' } }) });
    }
    if (url.pathname === `${API}/repos`) {
      return route.fulfill(
        json({
          schema: 1,
          kind: 'hub.release.repos',
          exit: 0,
          problem: null,
          repos: [
            { name: RED, listed: false, mode: null, reviewed: 0, ci: 'failure', red: true },
            { name: 'fixture-owner/alpha.nvim', listed: true, mode: 'auto', reviewed: 2, ci: 'success', red: false },
          ],
        }),
      );
    }
    if (url.pathname === `${API}/commits`) {
      return route.fulfill(
        json({
          schema: 1,
          kind: 'hub.release.commits',
          exit: 0,
          problem: null,
          repo: RED,
          commits: [
            { sha: S2, title: 'feat: <b>the newest</b>', author: 'Alice', date: '2026-11-07T10:00:00Z', released: false },
            { sha: S1, title: 'fix: the one before', author: 'Bob', date: '2026-11-06T10:00:00Z', released: true },
          ],
        }),
      );
    }
    if (url.pathname === `${API}/show`) {
      const sha = url.searchParams.get('sha') ?? '';
      return route.fulfill(
        json({
          schema: 1,
          kind: 'hub.release.show',
          exit: 0,
          problem: null,
          repo: RED,
          sha,
          show: {
            sha,
            already: false,
            prev: S1,
            compared: true,
            status: 'ahead',
            total_commits: 1,
            commits: [{ sha, author: 'Alice', title: 'feat: <b>the newest</b>' }],
            files: [
              { path: 'lua/beta/init.lua', status: 'modified' },
              { path: '.github/workflows/ci.yml', status: 'modified', flag: 'workflow' },
            ],
            files_total: 2,
            truncated: false,
          },
        }),
      );
    }
    return route.fulfill(json({ error: { code: 'not_found', message: 'no such route' } }, 404));
  });
  return stand;
}

async function openAssistant(page: Page): Promise<void> {
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await chooseView(page, 'Release a commit for the runner…');
  await expect(page.getByRole('heading', { name: 'Release a commit for the runner', level: 1 })).toBeVisible();
}

const focused = (page: Page): Promise<string> => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');

test('the first step is the real engine: an empty list and no GitHub is nothing to release', async ({ page }) => {
  const seen = await watch(page);
  await openAssistant(page);
  await expect(page.getByRole('heading', { name: 'Which repository?' })).toBeVisible();
  await expect(page.getByText('No repository to release a commit of')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Steps of the release' }).getByRole('listitem')).toHaveText(['Repository', 'Commit', 'What changed', 'Release', 'Result']);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
  await expectAccessible(page, 'the assistant with nothing to release');
});

test('the way to a release leads through the repository, the commit, its review aid and a question', async ({ page }) => {
  // What the page hands to the clipboard is kept, and handed on to the real one (the policy of the page lets a page
  // write there and not read).
  await page.addInitScript(() => {
    const kept: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = kept;
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (text: string) => {
      kept.push(text);
      return write(text);
    };
  });
  const seen = await watch(page);
  const stand = await standIn(page);
  await openAssistant(page);

  // 1. The repository: the one with the red CI first.
  const repos = page.getByRole('list').filter({ has: page.getByRole('button', { name: /fixture-owner/ }) }).getByRole('button');
  await expect(repos).toHaveCount(2);
  await expect(repos.nth(0)).toContainText('fixture-owner/beta.nvim');
  await expect(repos.nth(0)).toContainText('CI red');
  await expect(repos.nth(0)).toContainText('not on the list yet');
  await expect(repos.nth(1)).toContainText('on the list (auto), 2 released');
  await expectAccessible(page, 'step 1');
  // With the keyboard: the focus on the choice, Enter takes it.
  await repos.nth(0).focus();
  await page.keyboard.press('Enter');

  // 2. The commit. The new step begins at its heading; a title is foreign text, shown as text.
  await expect(page.getByRole('heading', { name: `Which commit of ${RED}?` })).toBeVisible();
  expect(await focused(page)).toBe(`Which commit of ${RED}?`);
  const commits = page.getByRole('button', { name: /^(1{12}|2{12})/ });
  await expect(commits).toHaveCount(2);
  await expect(commits.nth(0)).toContainText('feat: <b>the newest</b>');
  await expect(commits.nth(1)).toContainText('released');
  await expect(page.locator('b')).toHaveCount(0);
  await expectAccessible(page, 'step 2');
  await commits.nth(0).click();

  // 3. The review aid: the full id, what to look at first, the file that decides what the runner executes.
  await expect(page.getByRole('heading', { name: 'What this commit changes' })).toBeVisible();
  await expect(page.getByText(S2).first()).toBeVisible();
  await expect(page.getByText('Since the last released commit (111111111111). 1 commits, 2 files.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'To look at first' })).toContainText('Files that decide what the runner executes changed');
  const files = page.getByRole('heading', { name: 'Files' }).locator('+ ul').getByRole('listitem');
  await expect(files.nth(0)).toContainText('.github/workflows/ci.yml');
  await expect(files.nth(0)).toContainText('look closely: workflow');
  await expect(files.nth(1)).toContainText('lua/beta/init.lua');
  // No way on before the person says they looked, and nothing was sent.
  const next = page.getByRole('button', { name: 'On to the release' });
  await expect(next).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Release and re-run' })).toHaveCount(0);
  // The same as a command for a terminal, to copy.
  const command = `testing ci release ${RED} ${S2}`;
  await expect(page.getByLabel('The command that releases this commit')).toHaveText(command);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText('Copied.')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([command]);
  await expectAccessible(page, 'step 3');
  await page.getByLabel('I looked at these changes.').check();
  await expect(next).toBeEnabled();
  await next.click();

  // 4. The question, with the full id; back keeps what was looked at.
  await expect(page.getByRole('heading', { name: 'Release this commit?' })).toBeVisible();
  await expect(page.getByText(`Release this commit of ${RED} for the self-hosted runner`)).toBeVisible();
  await expect(page.locator('p.sha')).toHaveText(S2);
  await expectAccessible(page, 'step 4');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByLabel('I looked at these changes.')).toBeChecked();
  await page.getByRole('button', { name: 'On to the release' }).click();
  expect(stand.released).toEqual([]);
  await page.getByRole('button', { name: 'Release and re-run' }).click();
  // While the hub releases, the page says so and takes no second click.
  await expect(page.getByText('Releasing…')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Release and re-run' })).toBeDisabled();

  // 5. The result, with the runs that started again; exactly the chosen repository and commit were sent, once.
  await expect(page.getByRole('heading', { name: 'Result' })).toBeVisible();
  await expect(page.getByText('released', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Runs started again' }).locator('+ ul')).toContainText('71 ci (was failure) started again');
  expect(stand.released).toEqual([{ repo: RED, sha: S2 }]);
  expect(stand.asked).toEqual(['/repos', `/commits?repo=${RED}`, `/show?repo=${RED}&sha=${S2}`]);
  await expectAccessible(page, 'step 5');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'step 5 (dark)');

  // Another one begins at the first step; leaving goes back to the fleet.
  await page.getByRole('button', { name: 'Release another commit' }).click();
  await expect(page.getByRole('heading', { name: 'Which repository?' })).toBeVisible();
  await page.getByRole('button', { name: /All repositories/ }).click();
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a release the hub refuses stays at the question and says why; one whose re-run failed says both', async ({ page }) => {
  const seen = await watch(page);
  const stand = await standIn(page, { refuse: true });
  await openAssistant(page);
  const walk = async (): Promise<void> => {
    await page.getByRole('button', { name: /fixture-owner\/beta\.nvim/ }).click();
    await page.getByRole('button', { name: /^2{12}/ }).click();
    await page.getByLabel('I looked at these changes.').check();
    await page.getByRole('button', { name: 'On to the release' }).click();
    await page.getByRole('button', { name: 'Release and re-run' }).click();
  };
  await walk();
  await expect(page.getByRole('alert')).toContainText('not_shown: the review aid of this commit was not read just now');
  await expect(page.getByRole('heading', { name: 'Release this commit?' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Result' })).toHaveCount(0);
  expect(stand.released).toHaveLength(1);

  await page.unroute(`**${API}**`);
  await standIn(page, { rerunFails: true });
  await page.getByRole('button', { name: /All repositories/ }).click();
  await chooseView(page, 'Release a commit for the runner…');
  await walk();
  await expect(page.getByRole('heading', { name: 'Result' })).toBeVisible();
  await expect(page.getByText('released', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('testing.nvim says: re-run 72 failed: HTTP 403');
  await expect(page.getByText('not started: HTTP 403')).toBeVisible();
  await expectAccessible(page, 'a release whose re-run failed');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the steps of the assistant are accessible in ${scheme}, with the focus on a choice`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await standIn(page);
    await openAssistant(page);
    const first = page.getByRole('button', { name: /fixture-owner\/beta\.nvim/ });
    await first.hover();
    await first.focus();
    await expectAccessible(page, `step 1 with the focus on a choice (${scheme})`);
    await first.click();
    await page.getByRole('button', { name: /^2{12}/ }).click();
    await page.getByRole('heading', { name: 'What this commit changes' }).waitFor();
    await expectAccessible(page, `step 3 (${scheme})`);
    await page.getByLabel('I looked at these changes.').check();
    await page.getByRole('button', { name: 'On to the release' }).click();
    const go = page.getByRole('button', { name: 'Release and re-run' });
    await go.hover();
    await go.focus();
    await expectAccessible(page, `step 4 with the focus on the release (${scheme})`);
  });
}

/**
 * The fleet of the real hub with one repository whose run the runner guard refused, as the engine says it
 * (`ci_remote.guard`, a stood-in answer: nothing here asks GitHub, and nothing is released).
 */
async function refusedRun(page: Page, sha: string, repo: string = RED, why?: string): Promise<void> {
  const remote = {
    state: 'failure',
    repo,
    sha,
    branch: 'main',
    workflow: 'CI',
    os: { ubuntu: null, windows: null, macos: null },
    run: null,
    note: 'refused by the runner guard, no test ran <b>bold</b>',
    guard: 'refused',
    ...(why === undefined ? {} : { guard_why: why }),
  };
  await page.route('**/api/testing/fleet*', async (route) => {
    const response = await route.fetch();
    const doc = (await response.json()) as { repos: { ci_remote: unknown }[] };
    const first = doc.repos[0];
    if (first) first.ci_remote = remote;
    await route.fulfill({ response, json: doc });
  });
  // the page of the repository reads its own document: the same run there
  await page.route('**/api/testing/repo?*', async (route) => {
    // a test may end while the engine still reads the repository: nobody waits for this answer then
    const response = await route.fetch().catch(() => null);
    if (response === null) return;
    if (!response.ok()) return route.fulfill({ response });
    const doc = (await response.json()) as { repo?: { ci_remote: unknown } };
    if (doc.repo) doc.repo.ci_remote = remote;
    await route.fulfill({ response, json: doc });
  });
}

test('a commit the runner guard refused waits for its release: counted, filtered, and one click from its review aid', async ({ page }) => {
  const seen = await watch(page);
  const stand = await standIn(page);
  await refusedRun(page, S2);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();

  // a state of its own on the row, and counted in the bar of the page
  const waits = page.locator('[data-waits]');
  await expect(waits).toHaveCount(1);
  await expect(waits).toHaveText('waits for release');
  // counted once on the overview: as the button of the fleet that shows them alone
  const count = page.locator('[data-waiting-count]');
  await expect(count).toHaveCount(0);
  const filter = page.locator('[data-waiting]');
  await expect(filter).toHaveText('Repositories waiting for release: 1');
  // the table of the repositories (the page has others below it)
  const rows = page.locator('table').first().locator('tbody tr');
  const all = await rows.count();
  await expectAccessible(page, 'the fleet with a commit that waits for its release');

  // the button shows them alone, and takes the choice back
  await filter.click();
  await expect(rows).toHaveCount(1);
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await filter.click();
  await expect(rows).toHaveCount(all);

  // away from the overview the bar of the page counts them, and leads back to them alone
  await rows.first().getByRole('button').first().click();
  await expect(count).toHaveText('Repositories waiting for release: 1');
  await expectAccessible(page, 'a repository with the count of the waiting in the bar');
  await count.click();
  await expect(rows).toHaveCount(1);
  await expect(count).toHaveCount(0);
  await filter.click();

  // one click: the review aid of exactly this commit. Nothing is ticked, nothing was sent.
  await page.locator('[data-release]').click();
  await expect(page.getByRole('heading', { name: 'What this commit changes' })).toBeVisible();
  await expect(page.getByText(S2, { exact: true })).toBeVisible();
  const looked = page.getByRole('checkbox', { name: 'I looked at these changes.' });
  await expect(looked).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'On to the release' })).toBeDisabled();
  expect(stand.released).toEqual([]);
  expect(stand.asked.map((a) => a.replace(/\?.*$/, ''))).toEqual(['/repos', '/commits', '/show']);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a refused commit says why: a reason that is not known is said calmly, and one no release changes offers none', async ({ page }) => {
  test.setTimeout(ENGINE_TEST_TIMEOUT);
  const seen = await watch(page);
  await standIn(page);
  // The engine could not read the log of the job: the commit waits as before, and the page says that it does not know.
  await refusedRun(page, S2, RED, 'unknown');
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await expect(page.locator('[data-waits]')).toHaveText('waits for release');
  await expect(page.locator('[data-release]')).toHaveCount(1);
  await expect(page.locator('[data-refused]')).toHaveCount(0);
  const rows = page.locator('table').first().locator('tbody tr');
  await rows.first().getByRole('button').first().click();
  const unknown = page.locator('[data-why="unknown"]');
  await expect(unknown).toBeVisible(ENGINE);
  await expect(unknown).toHaveText('The reason is not known here: the log of the job could not be read, or it names none. The log of the job on GitHub says more.');
  await expect(page.getByRole('button', { name: 'Release this commit…' })).toBeVisible();
  await expectAccessible(page, 'a refused commit whose reason is not known');
  // a picture of both schemes for a review, only when asked for
  const shot = process.env['BADGE_SHOT'];
  await unknown.scrollIntoViewIfNeeded();
  if (shot) await page.screenshot({ path: `${shot}-unknown-light.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a refused commit whose reason is not known (dark)');
  if (shot) await page.screenshot({ path: `${shot}-unknown-dark.png` });
  await page.emulateMedia({ colorScheme: 'light' });

  // GitHub gave the guard no answer: no release is needed, so none is offered and the commit is not counted as waiting.
  await page.unroute('**/api/testing/fleet*');
  await page.unroute('**/api/testing/repo?*');
  await refusedRun(page, S2, RED, 'no_answer');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  const refused = page.locator('[data-refused]');
  await expect(refused).toHaveText('refused by the runner guard');
  await expect(page.locator('[data-waits]')).toHaveCount(0);
  await expect(page.locator('[data-waiting]')).toHaveCount(0);
  await expect(page.locator('[data-release]')).toHaveCount(0);
  await expectAccessible(page, 'the fleet with a run the guard refused without an answer of GitHub');
  if (shot) await page.screenshot({ path: `${shot}-noanswer-fleet-light.png` });
  await rows.first().getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: 'Refused by the runner guard', exact: true })).toBeVisible();
  await expect(page.locator('p[data-refused]')).toHaveText('Reason: GitHub did not answer the guard. Starting the run again is enough; no release is needed.');
  await expect(page.getByRole('button', { name: /Release (this|a) commit…/ })).toHaveCount(0);
  await expect(page.locator('[data-waiting-count]')).toHaveCount(0);
  await page.locator('p[data-refused]').scrollIntoViewIfNeeded();
  await expectAccessible(page, 'a run the guard refused without an answer of GitHub');
  if (shot) await page.screenshot({ path: `${shot}-noanswer-light.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a run the guard refused without an answer of GitHub (dark)');
  if (shot) await page.screenshot({ path: `${shot}-noanswer-dark.png` });

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a refused commit that is released here says that its runs started again, and waits no more', async ({ page }) => {
  const seen = await watch(page);
  const stand = await standIn(page);
  await refusedRun(page, S2);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await expect(page.locator('[data-waits]')).toHaveCount(1);

  // from the row through the review aid and the question to the result
  await page.locator('[data-release]').click();
  await expect(page.getByRole('heading', { name: 'What this commit changes' })).toBeVisible();
  await page.getByLabel('I looked at these changes.').check();
  await page.getByRole('button', { name: 'On to the release' }).click();
  await page.getByRole('button', { name: 'Release and re-run' }).click();
  await expect(page.getByRole('heading', { name: 'Result' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Runs started again' }).locator('+ ul')).toContainText('71 ci (was failure) started again');
  expect(stand.released).toEqual([{ repo: RED, sha: S2 }]);

  // the new state of the runs, on a click: asked about this commit of this repository, and nothing before it
  const asked: string[] = [];
  await page.route('**/api/testing/ci/commit?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(query.get('sha') ?? '');
    return route.fulfill({ json: { schema: 1, kind: 'hub.commit-ci', status: 'ok', ci: { state: 'running', sha: S2, url: null, guard: null, os: {} } } });
  });
  const show = page.getByRole('button', { name: 'Show the CI state of this commit' });
  expect(asked).toEqual([]);
  await show.click();
  const box = page.getByRole('dialog', { name: 'CI state of these commits' });
  await expect(box.getByRole('row').filter({ hasText: S2.slice(0, 10) })).toContainText('running');
  expect(asked).toEqual([S2]);
  await box.getByRole('button', { name: 'Close' }).click();
  await expect(show).toBeFocused();

  // back on the fleet the engine still reports the refused run: the row says what happened here, and counts no more
  await page.getByRole('button', { name: /All repositories/ }).click();
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await expect(page.locator('[data-restarted]')).toHaveText('released, runs started again');
  await expect(page.locator('[data-waits]')).toHaveCount(0);
  await expect(page.locator('[data-waiting]')).toHaveCount(0);
  await expect(page.locator('[data-release]')).toHaveCount(0);
  await expectAccessible(page, 'the fleet with a commit that was released here');
  // a picture of both schemes for a review, only when asked for
  const shot = process.env['BADGE_SHOT'];
  if (shot) await page.screenshot({ path: `${shot}-light.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'the fleet with a commit that was released here (dark)');
  if (shot) await page.screenshot({ path: `${shot}-dark.png` });

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a refused commit that is released by now is said, and no other commit is taken in its place', async ({ page }) => {
  const seen = await watch(page);
  const stand = await standIn(page);
  // S1 is released in the answers of the assistant
  await refusedRun(page, S1);
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await page.locator('[data-release]').click();
  const moved = page.locator('[data-moved]');
  await expect(moved).toContainText(`(${S1.slice(0, 12)}) is not one to release any more`);
  await expect(page.getByRole('heading', { name: /^Which commit/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What this commit changes' })).toHaveCount(0);
  expect(stand.asked.some((a) => a.startsWith('/show'))).toBe(false);
  expect(stand.released).toEqual([]);
  await expectAccessible(page, 'the assistant at a commit that moved on');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});

test('a repository the assistant does not offer is said at its first step', async ({ page }) => {
  const seen = await watch(page);
  const stand = await standIn(page);
  await refusedRun(page, S2, 'someone/else');
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), token());
  await page.goto('/');
  await page.locator('[data-release]').click();
  await expect(page.getByRole('heading', { name: 'Which repository?' })).toBeVisible();
  await expect(page.locator('[data-absent]')).toHaveText('someone/else is not among the repositories to release a commit of.');
  expect(stand.asked).toEqual(['/repos']);
  expect(stand.released).toEqual([]);
  await expectAccessible(page, 'the assistant for a repository it does not offer');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
