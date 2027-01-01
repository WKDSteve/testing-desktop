import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './load-guard';
import type { Page } from '@playwright/test';
import { focusOutside } from '../e2e/focus';
import { exportFiles } from './page';
import { BOARD, RUNS } from './pool';

// The page of testing mobil in a phone's window: the built page (dist-mobile) is served from a folder, and the shell of
// the app (Tauri's `invoke`) is a fake that answers the commands the page uses. The pairing form and the safe area are
// the page's own; the notch and the gesture bar of a real phone are the hand run on a device.

test.use({ locale: 'en-US', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const here = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(here, '..', 'dist-mobile');
const GOLDEN = resolve(here, '..', '..', 'crates', 'testing-hub', 'tests', 'fixtures', 'golden');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

let server: Server;
let origin = '';

test.beforeAll(async () => {
  if (!existsSync(join(DIST, 'index.mobile.html'))) throw new Error(`${DIST} is not built: run "pnpm mobile:build" first`);
  server = createServer((req, res) => {
    const name = (req.url ?? '/').split('?')[0]!.replace(/^\/+/, '') || 'index.mobile.html';
    const file = resolve(DIST, name);
    if (!file.startsWith(DIST) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
test.afterAll(() => server.close());

/**
 * The shell of the app, faked in the page: nobody is paired. `phone_pair` waits until the test lets it go and then
 * refuses with `bad_link`; choosing a vault folder answers with the golden export as the folder.
 */
async function fakeShell(page: Page): Promise<void> {
  await page.addInitScript((tree: Record<string, string>) => {
    let state = { paired: false, way: null, hub: null, name: null, confirm: false, vault: false };
    const win = window as unknown as Record<string, unknown>;
    win['__pairs'] = [] as unknown[];
    win['__TAURI_INTERNALS__'] = {
      invoke(cmd: string, args?: { request?: { link?: string }; path?: string }): Promise<unknown> {
        switch (cmd) {
          case 'phone_state':
            return Promise.resolve(state);
          case 'phone_scan':
            return Promise.resolve(win['__code'] ?? null);
          case 'phone_pair':
            return new Promise((_, reject) => (win['__pairs'] as unknown[]).push(() => reject({ kind: 'bad_link' })));
          case 'vault_pick':
            state = { ...state, vault: true };
            return Promise.resolve(state);
          case 'vault_list': {
            const prefix = args?.path ? `${args.path}/` : '';
            const seen = new Map<string, { name: string; dir: boolean; size: number }>();
            for (const [path, text] of Object.entries(tree)) {
              if (!path.startsWith(prefix)) continue;
              const rest = path.slice(prefix.length);
              const head = rest.split('/')[0]!;
              seen.set(head, { name: head, dir: rest.includes('/'), size: rest.includes('/') ? 0 : text.length });
            }
            return Promise.resolve([...seen.values()]);
          }
          case 'vault_read':
            return Promise.resolve(tree[args?.path ?? ''] ?? '');
          default:
            return Promise.reject({ kind: 'failed' });
        }
      },
    };
  }, exportFiles());
}

/** What the tests change in the document of a repository. */
type RepoDoc = { cases: unknown[]; cases_omitted: number; notes: string[]; metrics?: unknown; history?: unknown; repo: Record<string, unknown> };

/**
 * The shell of a phone that is paired, over the golden documents: what it was asked to do is kept in `__asked`. A test
 * changes what the hub says with `__ci(state)` (the CI of beta.nvim) and `__dropped()` (the hub took the pairing back);
 * `phone_pair` pairs again. With `update` it is an app that can update itself; a load waits until the test sets
 * `__loaded`. `own` changes the documents of the repository; with `held` the findings wait for `__found()`, and with
 * `__down` the hub does not answer.
 */
async function pairedShell(page: Page, update?: Record<string, unknown>, own: { repo?: (doc: RepoDoc) => void; held?: boolean } = {}): Promise<void> {
  const doc = (name: string) => readFileSync(join(GOLDEN, `${name}.json`), 'utf8');
  const repo = JSON.parse(doc('repo')) as RepoDoc;
  own.repo?.(repo);
  await page.addInitScript(
    (docs: { fleet: string; repo: string; findings: string; about: string; update: Record<string, unknown> | null; held: boolean; board: string; runs: typeof RUNS }) => {
      const nobody = { paired: false, way: null, hub: null, name: null, confirm: false, vault: false };
      const somebody = { paired: true, way: 'tunnel', hub: 'pc', name: 'Phone', confirm: true, vault: false };
      let state: Record<string, unknown> = somebody;
      let fleet = docs.fleet;
      const win = window as unknown as Record<string, unknown>;
      win['__ci'] = (word: string) => {
        const doc = JSON.parse(docs.fleet) as { repos: { name: string; ci_remote?: { state?: string } | null }[] };
        for (const repo of doc.repos) if (repo.name === 'beta.nvim' && repo.ci_remote) repo.ci_remote.state = word;
        fleet = JSON.stringify(doc);
      };
      win['__dropped'] = () => (state = nobody);
      const asked: string[] = [];
      win['__asked'] = asked;
      const answer = (status: number, body: string) => ({ status, contentType: 'application/json', etag: null, body, keptAt: null });
      win['__TAURI_INTERNALS__'] = {
        invoke(cmd: string, args?: { request?: { path?: string } }): Promise<unknown> {
          const path = args?.request?.path ?? '';
          const up = docs.update;
          if (up && cmd.startsWith('update_')) {
            if (cmd !== 'update_state') asked.push(cmd);
            const now = () => Promise.resolve({ ...up });
            if (cmd === 'update_auto') up['auto'] = (args as { on?: boolean }).on === true;
            if (cmd === 'update_look') up['found'] = { version: '0.1.0', build: 100412, bytes: 12_400_000 };
            if (cmd === 'update_allow') up['allowed'] = true;
            if (cmd === 'update_load') {
              if (!up['allowed']) return Promise.reject({ kind: 'not_allowed' });
              Object.assign(up, { loading: true, seen: 3_100_000 });
              return new Promise((done) => {
                win['__loaded'] = () => {
                  Object.assign(up, { loading: false, loaded: true, seen: 12_400_000 });
                  done({ ...up });
                };
              });
            }
            if (cmd === 'update_install') return Promise.reject({ kind: 'cancelled' });
            return now();
          }
          switch (cmd) {
            case 'phone_state':
              return Promise.resolve(state);
            case 'phone_forget':
              asked.push(cmd);
              state = nobody;
              return Promise.resolve(state);
            case 'phone_pair':
              state = somebody;
              return Promise.resolve(state);
            case 'link_trigger':
              asked.push(`${cmd} ${path}`);
              return Promise.resolve({ status: 202, body: '{}' });
            case 'link_fetch':
              if (!state['paired']) return Promise.reject({ kind: 'unpaired' });
              if (win['__down']) return Promise.reject({ kind: 'unreachable' });
              if (path.startsWith('/api/testing/about')) return Promise.resolve(answer(200, docs.about));
              if (path.startsWith('/api/testing/fleet')) return Promise.resolve(answer(200, fleet));
              if (path.startsWith('/api/testing/repo?')) return Promise.resolve(answer(200, docs.repo));
              if (path.startsWith('/api/testing/finding')) {
                if (docs.held && !win['__found']) return new Promise((done) => (win['__found'] = () => done(answer(200, docs.findings))));
                return Promise.resolve(answer(200, docs.findings));
              }
              if (path.startsWith('/api/testing/machines/runs')) {
                const q = new URLSearchParams(path.split('?')[1]);
                const runs = docs.runs.filter((r) => (!q.get('repo') || r.repo === q.get('repo')) && (!q.get('day') || r.at.startsWith(q.get('day')!)));
                return Promise.resolve(answer(200, JSON.stringify({ kind: 'hub.machine-runs', status: 'ok', runs, next: null })));
              }
              if (path.startsWith('/api/testing/machines')) return Promise.resolve(answer(200, docs.board));
              return Promise.resolve(answer(404, '{"error":{"code":"not_found","message":"not here"}}'));
            default:
              return Promise.reject({ kind: 'failed' });
          }
        },
      };
    },
    {
      fleet: doc('fleet'),
      repo: JSON.stringify(repo),
      findings: doc('findings'),
      about: JSON.stringify({ app: 'testing-desktop', version: '9.9.9', engine: { version: '0.9.0', git: '1234567', nvim: '0.12.2' }, engine_problem: null }),
      update: update ?? null,
      held: own.held ?? false,
      board: JSON.stringify(BOARD),
      runs: RUNS,
    },
  );
}

const askedOfShell = (page: Page) => page.evaluate(() => (window as unknown as { __asked: string[] }).__asked);

const APP = { supported: true, version: '0.1.0', build: 100398, auto: false, told: false, found: null, loading: false, seen: 0, loaded: false };

test('an update is looked for, loaded and installed, each by a tap; Android is asked before anything is loaded', async ({ page }, testInfo) => {
  const shot = async (name: string) => testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
  await pairedShell(page, { ...APP, told: true });
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Update the app' }).click();
  await expect(page.getByText('testing mobil 0.1.0, build 100398')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Look for a new version by itself' })).not.toBeChecked();
  const said = page.locator('.said');
  const look = page.getByRole('button', { name: 'Look for a new version' });
  await look.click();
  await expect(page.getByText('There is a new version: 0.1.0, build 100412 (12.4 MB).')).toBeVisible();
  await expect(look).toBeFocused();
  await shot('update-found');
  expect(await askedOfShell(page)).toEqual(['update_opened', 'update_look']);

  await page.getByRole('button', { name: 'Load it' }).click();
  await expect(said).toHaveText(/Android does not let testing install apps yet/);
  const allow = page.getByRole('button', { name: 'Open the setting of Android' });
  await expect(allow).toBeFocused();
  await shot('update-allow');
  await allow.click();
  const load = page.getByRole('button', { name: 'Load it' });
  await expect(load).toBeFocused();
  await load.click();
  await expect(page.getByRole('progressbar', { name: '3.1 of 12.4 MB loaded' })).toHaveJSProperty('value', 3_100_000);
  await expect(page.getByRole('button', { name: 'Stop loading' })).toBeFocused();
  await shot('update-loading');
  await page.evaluate(() => (window as unknown as { __loaded: () => void }).__loaded());
  const install = page.getByRole('button', { name: 'Install it' });
  await expect(install).toBeFocused();
  await expect(said).toHaveText(/Loaded and checked/);
  await expect(page.getByText(/Android asks before it installs/)).toBeVisible();
  for (const button of await page.locator('.settings button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  await shot('update-install');
  await install.click();
  // the person said no to Android: it can be tried again
  await expect(install).toBeFocused();
  expect((await askedOfShell(page)).filter((c) => c === 'update_install')).toHaveLength(1);
});

test('looking by itself is off and offered once; a version it found is said in a bar', async ({ page }, testInfo) => {
  await pairedShell(page, { ...APP });
  await page.goto(`${origin}/`);
  const offer = page.getByRole('region', { name: 'About this app' });
  await expect(offer).toContainText('It only looks');
  await testInfo.attach('update-offer', { body: await page.screenshot(), contentType: 'image/png' });
  await expect.poll(() => askedOfShell(page)).toEqual(['update_opened', 'update_told']);
  await offer.getByRole('button', { name: 'Switch it on' }).click();
  await expect(offer).toHaveCount(0);
  const settings = page.getByRole('button', { name: 'Settings' });
  await expect(settings).toBeFocused();
  await settings.click();
  await page.getByRole('button', { name: 'Update the app' }).click();
  await expect(page.getByRole('checkbox', { name: 'Look for a new version by itself' })).toBeChecked();

  const other = await page.context().newPage();
  await pairedShell(other, { ...APP, auto: true, told: true, found: { version: '0.1.0', build: 100412, bytes: 12_400_000 } });
  await other.goto(`${origin}/`);
  const bar = other.getByRole('region', { name: 'About this app' });
  await expect(bar).toContainText('There is a new version of testing.');
  await testInfo.attach('update-bar', { body: await other.screenshot(), contentType: 'image/png' });
  await bar.getByRole('button', { name: 'Show it' }).click();
  await expect(other.getByRole('heading', { name: 'Update the app' })).toBeFocused();
  await expect(bar).toHaveCount(0);
  expect(await askedOfShell(other)).toEqual(['update_opened']);
});

test('unpairing asks in a box: the safe answer first, Esc keeps the pairing, the focus is never lost', async ({ page }, testInfo) => {
  await pairedShell(page);
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Settings' }).click();
  const unpair = page.getByRole('button', { name: 'Unpair this phone' });
  const box = page.getByRole('alertdialog', { name: 'Unpair this phone?', description: /^Remove the pairing/ });
  await unpair.click();
  await expect(box.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await testInfo.attach('unpair', { body: await page.screenshot(), contentType: 'image/png' });
  // a finger's size, also in the box
  for (const button of await box.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  expect(await focusOutside(page, 'dialog[open]')).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(unpair).toBeFocused();
  expect(await askedOfShell(page)).toEqual([]);

  await unpair.click();
  await box.getByRole('button', { name: 'Unpair', exact: true }).click();
  // the button that asked is gone: the page to pair has the focus
  await expect(page.locator('#pair-h')).toBeFocused();
  expect(await askedOfShell(page)).toEqual(['phone_forget']);
});

test('starting the failed jobs again asks in a box, and the focus comes back to its button', async ({ page }) => {
  await pairedShell(page);
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  const again = page.getByRole('button', { name: 'Restart CI' });
  const box = page.getByRole('alertdialog', { name: 'Start the failed jobs again?', description: /beta\.nvim/ });
  await again.click();
  await expect(box.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await focusOutside(page, 'dialog[open]')).toEqual([]);
  await box.getByRole('button', { name: 'Cancel' }).click();
  await expect(box).toHaveCount(0);
  await expect(again).toBeFocused();
  expect(await askedOfShell(page)).toEqual([]);

  await again.click();
  await box.getByRole('button', { name: 'Start them again' }).click();
  await expect(page.locator('.notice')).toHaveText(/Started again/);
  await expect(again).toBeFocused();
  expect(await askedOfShell(page)).toEqual(['link_trigger /api/testing/ci-rerun']);
});

/** The app comes back to the front: the page reads again, also under an open question. */
const backInFront = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));

test('a question to start the jobs again goes with the red run, and does not come back with the next one', async ({ page }) => {
  await pairedShell(page);
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  const again = page.getByRole('button', { name: 'Restart CI' });
  const ci = (word: string) => page.evaluate((w) => (window as unknown as { __ci: (w: string) => void }).__ci(w), word);
  await again.click();
  await expect(page.getByRole('alertdialog')).toBeVisible();

  await ci('success');
  await backInFront(page);
  await expect(again).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  await ci('failure');
  await backInFront(page);
  await expect(again).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await askedOfShell(page)).toEqual([]);
  // asked for, it opens as before
  await again.click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
});

test('a question to unpair goes with the pairing the hub took back, and does not come back with a new one', async ({ page }) => {
  await pairedShell(page);
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Unpair this phone' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();

  await page.evaluate(() => (window as unknown as { __dropped: () => void }).__dropped());
  await backInFront(page);
  await expect(page.locator('#pair-h')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  await page.getByText('Pair with the link').click();
  await page.getByLabel('Pairing link').fill('testing://pair/x');
  await page.getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Testing' })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await askedOfShell(page)).toEqual([]);
});

test('the pairing form: usable while empty, says what is wrong at the field, waits with the same words', async ({ page }) => {
  await fakeShell(page);
  await page.goto(`${origin}/`);
  const go = page.getByRole('button', { name: 'Pair', exact: true });
  const link = page.getByLabel('Pairing link');
  await page.getByText('Pair with the link').click();
  await expect(go).toBeEnabled();

  // Nothing typed: the button works, the words stand at the field, and the cursor is in it.
  await go.click();
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute('aria-invalid', 'true');
  const problem = page.locator('#pair-link-problem');
  await expect(problem).toHaveText('Paste the pairing link first, or scan the code.');
  await expect(link).toHaveAttribute('aria-describedby', 'pair-link-problem');
  await expect(page.locator('.notice')).toHaveCount(0);

  // A link on its way: the button keeps its words, is locked and says it is busy; a second tap sends nothing.
  await link.fill('testing://pair/x');
  await expect(problem).toHaveCount(0);
  await go.click();
  await expect(go).toBeDisabled();
  await expect(go).toHaveAttribute('aria-busy', 'true');
  await expect(go).toHaveText('Pair');
  await expect(page.getByRole('status').filter({ hasText: 'Pairing …' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __pairs: unknown[] }).__pairs.length)).toBe(1);

  // The hub says no: the words are at the field again, the cursor goes back, the button is usable again.
  await page.evaluate(() => ((window as unknown as { __pairs: (() => void)[] }).__pairs[0] as () => void)());
  await expect(problem).toContainText('not a pairing link');
  await expect(link).toBeFocused();
  await expect(go).toBeEnabled();
  await expect(go).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('.notice')).toHaveCount(0);
});

test('a scanned code pairs without another tap; going back from the camera sends nothing', async ({ page }) => {
  await fakeShell(page);
  await page.goto(`${origin}/`);
  const scan = page.getByRole('button', { name: 'Scan the QR code' });
  const go = page.getByRole('button', { name: 'Pair', exact: true });
  const pairs = () => page.evaluate(() => (window as unknown as { __pairs: unknown[] }).__pairs.length);

  await scan.click();
  await expect(scan).toBeVisible();
  await expect(go).toHaveCount(0); // the form with the link stays folded
  expect(await pairs()).toBe(0);

  await page.evaluate(() => ((window as unknown as { __code: string }).__code = 'testing://pair/x'));
  await scan.click();
  await expect.poll(pairs).toBe(1);
  await expect(go).toBeDisabled();

  // What the hub refuses is said at the field, as for a pasted link.
  await page.evaluate(() => ((window as unknown as { __pairs: (() => void)[] }).__pairs[0] as () => void)());
  await expect(page.locator('#pair-link-problem')).toContainText('not a pairing link');
  await expect(go).toBeEnabled();
});

test.describe('the safe area of a phone', () => {
  test('the bar, the page and the notice keep out of the notch and the gesture bar', async ({ page }) => {
    await fakeShell(page);
    // A phone with a notch: Chrome's override of the safe-area insets stands in for the device.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
    await page.goto(`${origin}/`);
    await page.getByRole('button', { name: 'Read a folder' }).click();
    await expect(page.getByRole('heading', { name: 'Testing' })).toBeVisible();
    const px = (selector: string, property: string) =>
      page.locator(selector).first().evaluate((el, p) => parseFloat(getComputedStyle(el).getPropertyValue(p)), property);
    // the bar carries the room of the notch itself (and sticks to the very top, where the notch is)
    expect(await px('.bar', 'padding-top')).toBe(8 + 47);
    expect(await px('.bar', 'margin-top')).toBe(-47);
    expect(await px('.phone', 'padding-top')).toBe(47);
    expect(await px('.phone', 'padding-bottom')).toBe(32 + 34);
    // the first thing on the page is under the notch, not behind it
    const bar = await page.locator('header.bar').boundingBox();
    const first = await page.locator('header.bar .where').first().boundingBox();
    expect(bar!.y).toBe(0);
    expect(first!.y).toBeGreaterThanOrEqual(47);
  });

  test('the controls of the page are at least 44 px on a side', async ({ page }) => {
    await fakeShell(page);
    await page.goto(`${origin}/`);
    await page.getByRole('button', { name: 'Read a folder' }).click();
    await expect(page.getByRole('heading', { name: 'Testing' })).toBeVisible();
    await page.getByRole('button', { name: 'beta.nvim' }).click();
    await expect(page.getByRole('heading', { name: 'beta.nvim' })).toBeVisible();
    // each part of the view, as one is shown at a time
    const tabs = page.getByRole('tab');
    expect(await tabs.count()).toBeGreaterThan(2);
    for (const tab of await tabs.all()) {
      await tab.click();
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("button, select, summary, input:not([type='hidden'], [type='checkbox'])")]
          .map((el) => ({ el: `${el.tagName.toLowerCase()} ${(el.textContent ?? '').trim().slice(0, 16)}`, r: el.getBoundingClientRect() }))
          .filter(({ r }) => (r.width > 0 || r.height > 0) && (r.width < 43.5 || r.height < 43.5))
          .map(({ el, r }) => `${el} ${Math.round(r.width)}x${Math.round(r.height)}`),
      );
      expect(small, (await tab.textContent()) ?? '').toEqual([]);
    }
    const tap = await page.evaluate(() => getComputedStyle(document.querySelector('.phone')!).getPropertyValue('-webkit-tap-highlight-color'));
    expect(tap).toBe('rgba(0, 0, 0, 0)');
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('button')!).touchAction)).toBe('manipulation');
  });
});

test('the fields of the page are 16 px and what a translator must not touch is marked', async ({ page }) => {
  await fakeShell(page);
  await page.goto(`${origin}/`);
  const fieldSizes = () =>
    page.locator('input, select, textarea').evaluateAll((els) =>
      els
        .filter((el) => (el as HTMLInputElement).type !== 'hidden')
        .map((el) => parseFloat(getComputedStyle(el).fontSize)),
    );
  // the pairing form: a field smaller than 16 px makes a phone's browser zoom in when it gets the focus
  const pairing = await fieldSizes();
  expect(pairing.length).toBeGreaterThan(0);
  expect(pairing.filter((size) => size < 16)).toEqual([]);
  await page.getByRole('button', { name: 'Read a folder' }).click();
  await expect(page.getByRole('heading', { name: 'Testing' })).toBeVisible();
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'beta.nvim' })).toBeVisible();
  expect((await fieldSizes()).filter((size) => size < 16)).toEqual([]);
  // names, paths and output stay as they are under a page translator
  const untranslated = (selector: string) =>
    page.locator(selector).evaluateAll((els) => els.map((el) => el.closest('[translate="no"]') !== null));
  const heading = await untranslated('h1');
  expect(heading.length).toBeGreaterThan(0);
  expect(heading).not.toContain(false);
  for (const selector of ['.mono', 'pre']) {
    const flags = await untranslated(selector);
    expect(flags.length, selector).toBeGreaterThan(0);
    expect(flags, selector).not.toContain(false);
  }
});

test('the settings open the versions: the app of the phone, and the engine of its hub', async ({ page }, testInfo) => {
  await pairedShell(page, { ...APP, told: true });
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Settings' }).click();
  const button = page.getByRole('button', { name: 'Versions' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Versions' });
  const app = dialog.locator('[data-group="app"]');
  // the app on the phone, not the program on the computer
  await expect(app.locator('[data-row="version"]')).toHaveText(/Version\s*0\.1\.0/);
  await expect(app.locator('[data-row="build"]')).toContainText('100398');
  await expect(dialog.locator('[data-group="engine-0"] [data-row="running"]')).toHaveText(/Running\s*1234567/);
  await testInfo.attach('versions', { body: await page.screenshot(), contentType: 'image/png' });
  for (const each of await dialog.getByRole('button').all()) expect((await each.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
});

const tabs = (page: Page) => page.getByRole('tab').evaluateAll((all) => all.map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()));
const chosen = (page: Page) => page.getByRole('tab', { selected: true });
/** Nothing sticks out at the side, also on a small phone. */
async function fits(page: Page, what: string): Promise<void> {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what} at ${width}`).toBe(true);
  }
}

test('a repository shows one part at a time: what waits stands at its tab, what was typed stays', async ({ page }, testInfo) => {
  await pairedShell(page);
  await page.goto(`${origin}/`);
  await expect(page.getByRole('button', { name: 'beta.nvim' })).toBeVisible();
  expect(await tabs(page)).toEqual(['Repos 1', 'Machines', 'Cost']);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'beta.nvim' })).toBeFocused();
  await expect(chosen(page)).toHaveText(/Red cases/);
  expect(await tabs(page)).toEqual(['Red cases 2', 'Findings 4', 'History', 'Runs', 'Cost', 'Release']);
  // the states and the one thing to do stand above the parts, in each of them
  for (const tab of await page.getByRole('tab').all()) {
    await tab.click();
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await expect(page.getByRole('tabpanel')).toHaveAccessibleName(((await tab.textContent()) ?? '').replace(/\s+/g, ' ').trim());
    await expect(page.getByText('local 2 failed')).toBeVisible();
    await expect(page.getByRole('link', { name: 'CI red' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Restart CI' })).toBeVisible();
    await fits(page, (await tab.textContent()) ?? '');
  }

  // the keyboard: the choice follows the focus, one stop for the whole strip, and it goes round
  await page.getByRole('tab', { name: 'Red cases' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Release' })).toBeFocused();
  // the strip is wider than the phone: it brings the chosen one into sight, on both ends
  await expect(chosen(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Home');
  await expect(chosen(page)).toBeInViewport({ ratio: 1 });
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect(chosen(page)).toHaveText('Runs');
  await expect(chosen(page)).toBeFocused();
  await expect(chosen(page)).toBeInViewport({ ratio: 1 });
  expect(await page.locator('[role=tab][tabindex="0"]').count()).toBe(1);

  // what was typed outlives another part, the settings and a reload of the data
  const search = page.getByRole('searchbox');
  await search.fill('2222');
  await expect(page.getByRole('row').filter({ hasText: '2222222' })).toHaveCount(2);
  // each system of the CI, as in the columns of the table on the PC
  await expect(page.getByRole('tabpanel').getByText('windows', { exact: true })).toBeVisible();
  await testInfo.attach('runs', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('tab', { name: 'Cost' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(chosen(page)).toHaveText('Cost');
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(chosen(page)).toHaveText('Cost');
  await page.getByRole('tab', { name: 'Runs' }).click();
  await expect(search).toHaveValue('2222');

  // back: the focus is on the row that was tapped; opened again it begins with its first part
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('button', { name: 'beta.nvim' })).toBeFocused();
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(chosen(page)).toHaveText(/Red cases/);
});

test('a part with nothing in it has no tab, and one that comes later does not push itself before what is read', async ({ page }) => {
  await pairedShell(page, undefined, {
    held: true,
    repo: (doc) => {
      Object.assign(doc, { cases: [], cases_omitted: 0, notes: [], metrics: null });
    },
  });
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(chosen(page)).toHaveText('History');
  expect(await tabs(page)).toEqual(['History', 'Runs', 'Release']);
  await page.evaluate(() => (window as unknown as { __found: () => void }).__found());
  await expect(page.getByRole('tab', { name: 'Findings' })).toBeVisible();
  expect(await tabs(page)).toEqual(['Findings 4', 'History', 'Runs', 'Release']);
  await expect(chosen(page)).toHaveText('History');
});

test('the list of repositories: found by name, the red ones alone, and both stay when another part was open', async ({ page }) => {
  await pairedShell(page);
  await page.goto(`${origin}/`);
  const rows = page.locator('[data-open]');
  await expect(rows).toHaveCount(3);
  const red = page.getByRole('button', { name: 'Only red' });
  await red.click();
  await expect(red).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveText(/beta\.nvim\s*local 2 failed\s*CI red/);
  await red.click();
  await page.getByRole('searchbox').fill('gam');
  await expect(rows).toHaveCount(1);
  await page.getByRole('tab', { name: 'Cost' }).click();
  await expect(rows.first()).toBeHidden();
  await fits(page, 'the cost');
  await page.getByRole('tab', { name: 'Repos' }).click();
  await expect(rows).toHaveCount(1);
  await fits(page, 'the repositories');
});

test('a machine: its days, repositories and runs as parts, and the way back leads to where it was opened', async ({ page }, testInfo) => {
  await pairedShell(page);
  await page.goto(`${origin}/`);
  await page.getByRole('tab', { name: 'Machines' }).click();
  const bench = page.getByRole('button', { name: 'Workshop PC' });
  await expect(bench).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Machines' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
  await fits(page, 'the machines');
  await testInfo.attach('machines', { body: await page.screenshot(), contentType: 'image/png' });
  await bench.click();
  await expect(page.getByRole('heading', { name: 'Workshop PC' })).toBeFocused();
  expect(await tabs(page)).toEqual(['Days', 'Repos', 'Runs']);
  await expect(page.getByText('processor 78 %')).toBeVisible();
  for (const tab of await page.getByRole('tab').all()) {
    await tab.click();
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await fits(page, (await tab.textContent()) ?? '');
  }

  // a day narrows the runs, which are another part here: a button leads there
  await page.getByRole('tab', { name: 'Days' }).click();
  const panel = page.getByRole('tabpanel');
  await panel.getByRole('group', { name: 'Day by day' }).getByRole('button').last().click();
  await panel.getByRole('button', { name: /^Runs on/ }).click();
  await expect(chosen(page)).toHaveText('Runs');
  await expect(page.getByRole('heading', { name: /^Runs on/ })).toBeVisible();
  await expect(page.getByRole('rowheader')).toHaveCount(1);

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(bench).toBeFocused();
  // a machine without a run has nothing to choose from
  await page.getByRole('button', { name: 'Small Pi' }).click();
  await expect(page.getByText('No run on this machine is known yet.')).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back' }).click();

  // from a repository to the machine, and back to the repository
  await page.getByRole('tab', { name: 'Repos' }).click();
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await page.getByRole('tab', { name: 'Runs' }).click();
  await page.getByRole('tabpanel').getByRole('button', { name: 'Workshop PC' }).first().click();
  await expect(page.getByRole('heading', { name: 'Workshop PC' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'beta.nvim' })).toBeVisible();
  await expect(chosen(page)).toHaveText('Runs');
});

test('the settings are pages: each row says how it stands, and back leads to the row', async ({ page }, testInfo) => {
  await pairedShell(page, { ...APP, told: true });
  await page.goto(`${origin}/`);
  const gear = page.getByRole('button', { name: 'Settings' });
  await gear.click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeFocused();
  await expect(page.locator('[data-open]').first()).toBeHidden();
  await testInfo.attach('settings', { body: await page.screenshot(), contentType: 'image/png' });
  for (const [name, state, inside] of [
    ['Connection', 'SSH tunnel: pc', 'Name of this phone'],
    ['Notices', 'only through Tailscale', 'Notices come only through Tailscale'],
    ['Update the app', '0.1.0', 'testing mobil 0.1.0, build 100398'],
  ] as const) {
    const row = page.getByRole('button', { name });
    await expect(row).toContainText(state);
    await row.click();
    await expect(page.getByRole('heading', { name })).toBeFocused();
    await expect(page.getByText(inside)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Unpair this phone' })).toHaveCount(0);
    await fits(page, name);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(row).toBeFocused();
  }
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(gear).toBeFocused();
  await expect(page.locator('[data-open]').first()).toBeVisible();
});

test('a hub that stops answering is said in full, and what was read stays', async ({ page }) => {
  await pairedShell(page);
  await page.goto(`${origin}/`);
  await expect(page.getByText('up to date')).toBeVisible();
  const words = page.getByText('The hub does not answer. Is the SSH tunnel open, and the hub running?');
  await expect(words).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as Record<string, unknown>)['__down'] = true));
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(words).toBeVisible();
  await expect(page.getByText('up to date')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'beta.nvim' })).toBeVisible();
  await fits(page, 'the trouble');
});
