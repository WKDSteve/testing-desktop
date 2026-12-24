import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './load-guard';
import type { Page } from '@playwright/test';
import { focusOutside } from '../e2e/focus';
import { exportFiles } from './page';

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

/**
 * The shell of a phone that is paired, over the golden documents: what it was asked to do is kept in `__asked`. A test
 * changes what the hub says with `__ci(state)` (the CI of beta.nvim) and `__dropped()` (the hub took the pairing back);
 * `phone_pair` pairs again.
 */
async function pairedShell(page: Page): Promise<void> {
  const doc = (name: string) => readFileSync(join(GOLDEN, `${name}.json`), 'utf8');
  await page.addInitScript(
    (docs: { fleet: string; repo: string; findings: string }) => {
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
              if (path.startsWith('/api/testing/fleet')) return Promise.resolve(answer(200, fleet));
              if (path.startsWith('/api/testing/repo?')) return Promise.resolve(answer(200, docs.repo));
              if (path.startsWith('/api/testing/finding')) return Promise.resolve(answer(200, docs.findings));
              return Promise.resolve(answer(404, '{"error":{"code":"not_found","message":"not here"}}'));
            default:
              return Promise.reject({ kind: 'failed' });
          }
        },
      };
    },
    { fleet: doc('fleet'), repo: doc('repo'), findings: doc('findings') },
  );
}

const askedOfShell = (page: Page) => page.evaluate(() => (window as unknown as { __asked: string[] }).__asked);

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
  const again = page.getByRole('button', { name: 'Start the failed jobs again' });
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
  const again = page.getByRole('button', { name: 'Start the failed jobs again' });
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

  await page.getByLabel('Pairing link').fill('testing://pair/x');
  await page.getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await askedOfShell(page)).toEqual([]);
});

test('the pairing form: usable while empty, says what is wrong at the field, waits with the same words', async ({ page }) => {
  await fakeShell(page);
  await page.goto(`${origin}/`);
  const go = page.getByRole('button', { name: 'Pair', exact: true });
  const link = page.getByLabel('Pairing link');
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

test.describe('the safe area of a phone', () => {
  test('the bar, the page and the notice keep out of the notch and the gesture bar', async ({ page }) => {
    await fakeShell(page);
    // A phone with a notch: Chrome's override of the safe-area insets stands in for the device.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
    await page.goto(`${origin}/`);
    await page.getByRole('button', { name: 'Choose its folder' }).click();
    await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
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
    await page.getByRole('button', { name: 'Choose its folder' }).click();
    await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
    await page.getByRole('button', { name: 'beta.nvim' }).click();
    await expect(page.getByRole('heading', { name: 'beta.nvim' })).toBeVisible();
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button, select, summary, input:not([type='hidden'], [type='checkbox'])")]
        .map((el) => ({ el: `${el.tagName.toLowerCase()} ${(el.textContent ?? '').trim().slice(0, 16)}`, r: el.getBoundingClientRect() }))
        .filter(({ r }) => (r.width > 0 || r.height > 0) && (r.width < 43.5 || r.height < 43.5))
        .map(({ el, r }) => `${el} ${Math.round(r.width)}x${Math.round(r.height)}`),
    );
    expect(small).toEqual([]);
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
  await page.getByRole('button', { name: 'Choose its folder' }).click();
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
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
