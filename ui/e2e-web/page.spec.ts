import { readFileSync } from 'node:fs';
import { expect, isMachineFault, test } from './load-guard';
import AxeBuilder from '@axe-core/playwright';
import { expectAccessible } from '../e2e/a11y';
import { changed, exportFiles, fakePicker, FILE, openExport, pageUrl, violations, watchPage, type Watch } from './page';

// The single file, opened from disk, on an export folder: what it shows, and that it never does what it must not: a
// request, a violation of its policy, an error, a touch at another page's database.

test.use({ locale: 'en-US' });

const ALPHA = 'repos/alpha.nvim-356bf237c7fc.json';
const BETA = 'repos/beta.nvim-ac6d3a4ece7f.json';

async function clean(page: import('@playwright/test').Page, seen: Watch): Promise<void> {
  expect(seen.requests).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
}

test('the file holds its own policy and the way in asks for a folder to read', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, exportFiles());
  await page.goto(pageUrl());
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("connect-src 'none'");
  // WebAssembly for the core of the editor, nothing else: no worker, no eval
  expect(policy).toContain("script-src 'unsafe-inline' 'wasm-unsafe-eval';");
  expect(policy).not.toContain('worker-src');
  await expect(page.getByRole('heading', { name: 'Open an export folder' })).toBeVisible();
  await expect(page).toHaveTitle('Testing');
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await expect(page).toHaveTitle('Testing - testing-results');
  expect(await page.evaluate(() => (window as unknown as { __pickerOptions: unknown[] }).__pickerOptions)).toEqual([
    { id: 'testing-web-export', mode: 'read' },
  ]);
  await clean(page, seen);
});

test('the fleet and a repository are those of the export, with how old it is and without the hub', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, exportFiles());
  await openExport(page);
  // Red first, then by name.
  await expect(page.getByRole('rowheader')).toHaveText(['beta.nvim', 'alpha.nvim', 'gamma.nvim']);
  await expect(page.getByText(/^Export of .*ago\)$/)).toBeVisible();
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Red cases' })).toBeVisible();
  // The log of the runs comes with the document of the repository, also from a folder.
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  // No run of alpha names its slowest cases or skips: no section, not an empty one.
  await expect(page.getByRole('heading', { name: 'Cases of a run' })).toHaveCount(0);
  // An export holds no findings: the section is not there, not empty.
  await expect(page.getByRole('heading', { name: 'Findings' })).toHaveCount(0);
  await expect(page.getByText(/pair|testing-hub/i)).toHaveCount(0);
  // A run of beta does: the slowest first, the reasons by how often they are, the unnamed rest last.
  await page.getByRole('button', { name: /All repositories/ }).click();
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(page.getByRole('list', { name: 'Slowest cases' }).getByRole('listitem')).toHaveText([/^1\.2 s TESTS\/x_spec\.lua::x::reads a file$/, /^0\.3 s TESTS\/x_spec\.lua::x::writes a file$/]);
  await expect(page.getByRole('list', { name: 'Skipped or not applicable, by reason' }).getByRole('listitem')).toHaveText(['2 × no tmux here', '1 × other reasons']);
  await clean(page, seen);
});

test('the palette and the menus are those of the hub, and Help names the folder', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, exportFiles());
  await openExport(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('beta');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'beta.nvim' })).toBeVisible();
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Help' }).click();
  await expect(page.getByRole('menu')).toContainText('Folder: testing-results');
  await page.keyboard.press('Escape');
  await clean(page, seen);
});

test('Help opens the versions: the pins of the page and the engine that wrote the export', async ({ page }) => {
  const seen = await watchPage(page);
  const files = changed(exportFiles(), 'fleet.json', (doc) => {
    doc['engine'] = { version: '0.9.0', git: '1234567', nvim: '0.12.2' };
  });
  await fakePicker(page, files);
  await openExport(page);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Help' }).click();
  await page.getByRole('menuitem', { name: 'Versions', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Versions' });
  const engine = dialog.locator('[data-group="engine-0"]');
  await expect(engine.locator('[data-row="running"]')).toHaveText(/Wrote the export\s*1234567/);
  await expect(engine).toContainText('is not the one this page was tested with');
  await expect(dialog.locator('[data-group="env"]')).toContainText('Web page, without a program behind it');
  await expectAccessible(page, 'the versions');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await clean(page, seen);
});

test('a new export in the folder shows when the window gets the focus back, and half of one does not', async ({ page }) => {
  const seen = await watchPage(page);
  const files = exportFiles();
  await fakePicker(page, files);
  await openExport(page);
  const count = await page.getByRole('rowheader').count();
  expect(count).toBeGreaterThan(0);

  // A file of a new export is there, its manifest not yet: the sum does not match, the page stays on what it read.
  const next = changed(files, 'fleet.json', (doc) => {
    (doc['repos'] as unknown[]).splice(0, 1);
    doc['digest'] = 'sha256:0123456789abcdef';
  });
  await page.evaluate((text) => (window as unknown as { __disk: { set(p: string, t: string): void } }).__disk.set('fleet.json', text), next['fleet.json'] as string);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('alert')).toContainText('does not match its sum');
  await expect(page.getByRole('rowheader')).toHaveCount(count);

  // The manifest comes last: now the export is whole.
  await page.evaluate((text) => (window as unknown as { __disk: { set(p: string, t: string): void } }).__disk.set('testing-export.json', text), next['testing-export.json'] as string);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('rowheader')).toHaveCount(count - 1);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await clean(page, seen);
});

test('a folder that is no good export stays on the way in and says why', async ({ page }) => {
  const seen = await watchPage(page);
  const files = exportFiles();
  const cases: [Record<string, string>, RegExp][] = [
    [{ 'notes.txt': 'x' }, /no testing-export\.json/],
    [{ ...files, 'fleet.json': `${files['fleet.json']} ` }, /does not match its sum/],
    [(() => { const { [ALPHA]: _gone, ...rest } = files; return rest; })(), /is missing/],
    [{ ...files, 'testing-export.json': (files['testing-export.json'] as string).replace('"schema":"testing-export/1"', '"schema":"testing-export/2"').replace('"schema": "testing-export/1"', '"schema": "testing-export/2"') }, /too old/],
  ];
  for (const [folder, message] of cases) {
    const context = await page.context().newPage();
    const inner = await watchPage(context);
    await fakePicker(context, folder);
    await context.goto(pageUrl());
    await context.getByRole('button', { name: 'Choose folder' }).click();
    await expect(context.getByRole('alert')).toContainText(message);
    await expect(context.getByRole('button', { name: 'Choose folder' })).toBeVisible();
    await clean(context, inner);
    await context.close();
  }
  expect(seen.requests).toEqual([]);
});

test('a red CI run names the command that releases its commit, to copy; the page itself releases nothing', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, exportFiles());
  await openExport(page);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'Refused by the runner guard?' })).toBeVisible();
  // The repository and the full commit id of the export, as the command of a terminal.
  await expect(page.getByLabel('The command that releases this commit')).toHaveText(`testing ci release fixture-owner/beta.nvim ${'e'.repeat(40)}`);
  // The button copies, or says that the browser did not let it: either way the text stays to be selected.
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText(/^(Copied\.|The browser did not allow the clipboard)/)).toBeVisible();
  // No assistant and no release from a page without a hub.
  await expect(page.getByRole('button', { name: /Release/ })).toHaveCount(0);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'View' }).click();
  await expect(page.getByRole('menu').getByRole('menuitemradio', { name: /Release a commit/ })).toHaveCount(0);
  // Neither a stepped run nor a release here: the tab View holds the overview alone, without the submenu of the runs.
  await expect(page.getByRole('menu').getByRole('menuitemradio')).toHaveText(['All repositories']);
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /^Runs and release/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // A repository whose CI is green names none.
  await page.getByRole('button', { name: /All repositories/ }).click();
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Refused by the runner guard?' })).toHaveCount(0);
  await clean(page, seen);
});

test('the history of a repository: the numbers of the engine, a filter, and a red case as text', async ({ page }) => {
  const seen = await watchPage(page);
  const hostile = '<img src=x onerror=window.__xss=2>';
  const files = changed(exportFiles(), BETA, (doc) => {
    const history = doc['history'] as { stats: { red_top: { id: string; n: number }[] } };
    (history.stats.red_top[0] as { id: string }).id = hostile;
  });
  await fakePicker(page, files);
  await openExport(page);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  const section = page.getByRole('region', { name: 'History' });
  await expect(section).toContainText('Green, last 30 days');
  await expect(section).toContainText('50%');
  await expect(section).toContainText('Most often red');
  await expect(section).toContainText(hostile);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  const rows = section.getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText('a part of the suite');
  await section.getByLabel('Only red').check();
  await expect(rows).toHaveCount(3);
  await section.getByLabel('Only red').uncheck();
  // the search: nothing matches, then the list is whole again
  const search = section.getByLabel('Search runs (commit, result, red case)');
  await search.fill('no run has this text');
  await expect(rows).toHaveCount(2);
  await expect(section).toContainText('No run matches.');
  await expect(section.getByRole('button', { name: 'Save as CSV' })).toBeDisabled();
  await search.fill('');
  await expect(rows).toHaveCount(4);
  await expect(section).toContainText('3 of 3');
  // the shown runs as a file: a download made in the page, no request
  const [download] = await Promise.all([page.waitForEvent('download'), section.getByRole('button', { name: 'Save as CSV' }).click()]);
  expect(download.suggestedFilename()).toBe('beta.nvim-runs.csv');
  const csv = readFileSync(await download.path(), 'utf8');
  const lines = csv.split(String.fromCharCode(13, 10));
  expect(lines[0]).toBe('ts,kind,scope,verdict,ms,sha,dirty,profile,red,red_more');
  expect(lines).toHaveLength(5);
  await clean(page, seen);
});

test('a number explains itself on a tap, and what is red is copied from its row and from its shared message', async ({ page }) => {
  const seen = await watchPage(page);
  // the page may write the clipboard but not read it: what it writes is kept here
  await page.addInitScript(() => {
    const written: string[] = [];
    Object.assign(window, { written });
    navigator.clipboard.writeText = (text) => (written.push(text), Promise.resolve());
  });
  const files = changed(exportFiles(), BETA, (doc) => {
    const base = (doc['cases'] as Record<string, unknown>[])[0] as Record<string, unknown>;
    doc['cases'] = [1, 2].map((n) => ({ ...base, id: `a::${n}`, name: `case ${n}`, describe: [], line: n, message: `took ${n} ms` }));
    const stats = (doc['history'] as { stats: Record<string, unknown> }).stats;
    stats['red_top'] = [{ id: 'a::1', n: 7 }];
    stats['flaky'] = ['a::1'];
  });
  await fakePicker(page, files);
  await openExport(page);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  const history = page.getByRole('region', { name: 'History' });

  const why = history.getByText('Runs of single files do not count.');
  await expect(why).toBeHidden();
  await history.getByLabel('What does “Green, last 30 days” mean?').click();
  await expect(why).toBeVisible();

  const row = history.getByRole('listitem').filter({ hasText: '7 ×' });
  await expect(row).toContainText('flaky');
  const copy = row.getByRole('button', { name: 'Copy the case a::1' });
  const box = await copy.boundingBox();
  expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await copy.click();
  await expect(row.getByRole('status')).toHaveText('Copied.');
  await page.getByRole('button', { name: 'Copy the message of 2 cases: took 1 ms' }).click();
  const written = await page.evaluate(() => (window as unknown as { written: string[] }).written);
  expect(written).toHaveLength(2);
  expect(written[0]).toContain('a::1\ntook 1 ms');
  expect(written[1]).toBe('took 1 ms\nTESTS/x_spec.lua:1\nTESTS/x_spec.lua:2');
  await clean(page, seen);
});

test('the cost of the runs of the whole fleet, from the fleet document', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, exportFiles());
  await openExport(page);
  const section = page.getByRole('region', { name: 'Cost of the runs of the whole fleet on this machine' });
  await expect(section).toBeVisible();
  const fleet = JSON.parse(exportFiles()['fleet.json'] as string) as { metrics: { runs: number } };
  await expect(section).toContainText(`in ${fleet.metrics.runs} heavy runs in all`);
  await clean(page, seen);
});

type Day = { day: string; runs: number; minutes: number; green?: number; red?: number };

test('the red days of the fleet show as a red stripe below the minutes, from green and red of the days', async ({ page }) => {
  const seen = await watchPage(page);
  // the engine's fleet document, with the middle day made red: one red run of one
  const files = changed(exportFiles(), 'fleet.json', (doc) => {
    const days = (doc['metrics'] as { days: Day[] }).days;
    expect(days.map((d) => [d.day, d.green, d.red])).toEqual([
      ['2026-10-29', 1, 0],
      ['2026-10-30', 1, 0],
      ['2026-10-31', 3, 0],
    ]);
    Object.assign(days[1] as Day, { green: 0, red: 1 });
  });
  await fakePicker(page, files);
  await openExport(page);
  const section = page.getByRole('region', { name: 'Cost of the runs of the whole fleet on this machine' });
  const stripe = section.getByTestId('metrics-stripe');
  await expect(stripe.locator('li')).toHaveCount(3);
  expect(await stripe.locator('li').evaluateAll((els) => els.map((e) => [e.getAttribute('data-day'), e.getAttribute('data-tone')]))).toEqual([
    ['2026-10-29', 'green'],
    ['2026-10-30', 'red'],
    ['2026-10-31', 'green'],
  ]);
  // the colour of the red day is the page's red, not the green one
  const colour = (day: string) => stripe.locator(`li[data-day="${day}"]`).evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await colour('2026-10-30')).not.toBe(await colour('2026-10-29'));
  expect(await colour('2026-10-30')).toBe(await section.locator('.legend .key.red').evaluate((e) => getComputedStyle(e).backgroundColor));
  // a screen reader hears the same in the words of the day
  await expect(section.getByRole('listitem', { name: '2026-10-30: 1 runs, 2 minutes, 0 green, 1 red' })).toHaveCount(1);
  await expect(section.getByText('a red run that day')).toBeVisible();
  await clean(page, seen);
});

test('an export from before green and red of the days shows the minutes without a stripe', async ({ page }) => {
  const seen = await watchPage(page);
  const files = changed(exportFiles(), 'fleet.json', (doc) => {
    for (const d of (doc['metrics'] as { days: Day[] }).days) {
      delete d.green;
      delete d.red;
    }
  });
  await fakePicker(page, files);
  await openExport(page);
  const section = page.getByRole('region', { name: 'Cost of the runs of the whole fleet on this machine' });
  await expect(section.getByRole('listitem', { name: '2026-10-30: 1 runs, 2 minutes' })).toHaveCount(1);
  await expect(section.getByTestId('metrics-stripe')).toHaveCount(0);
  await clean(page, seen);
});

test('hostile output of an export is shown as text, and a link is made only of a CI run of GitHub', async ({ page }) => {
  const seen = await watchPage(page);
  const files = changed(exportFiles(), BETA, (doc) => {
    const cases = doc['cases'] as Record<string, unknown>[];
    (cases[0] as Record<string, unknown>)['message'] = `<img src=x onerror=window.__xss=1> ${String.fromCodePoint(0x202e)}reversed`;
    const repo = doc['repo'] as { ci_remote: { run: { url: string } | null } | null };
    if (repo.ci_remote?.run) repo.ci_remote.run.url = 'https://github.com/WKDSteve/testing.nvim/actions/runs/1';
  });
  await fakePicker(page, files);
  await openExport(page);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(page.locator('main')).toContainText('<img src=x onerror=window.__xss=1>');
  await expect(page.locator('main')).toContainText('⟦U+202E⟧');
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  await expect(page.locator('main img')).toHaveCount(0);
  for (const href of await page.locator('main a').evaluateAll((links) => links.map((a) => a.getAttribute('href')))) {
    expect(href).toMatch(/^https:\/\/github\.com\/WKDSteve\/[^/]+\/actions\/runs\/\d+/);
  }
  await clean(page, seen);
});

test('the database of another page on this origin stays as it is, and nothing of an export is kept', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, exportFiles());
  await page.goto(pageUrl());
  // What tasks-web left in this browser: every local file shares the origin file://.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('tasks-web', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('handles');
        open.onerror = () => reject(new Error('open'));
        open.onsuccess = () => {
          const tx = open.result.transaction('handles', 'readwrite');
          tx.objectStore('handles').put('the folders of tasks-web', 'list');
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();

  const state = await page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name).sort();
    const other = await new Promise<unknown>((resolve, reject) => {
      const open = indexedDB.open('tasks-web');
      open.onerror = () => reject(new Error('open'));
      open.onsuccess = () => {
        const get = open.result.transaction('handles').objectStore('handles').get('list');
        get.onsuccess = () => {
          open.result.close();
          resolve(get.result);
        };
      };
    });
    return { names, other, local: localStorage.length, session: sessionStorage.length };
  });
  expect(state.other).toBe('the folders of tasks-web');
  expect(state.names.every((n) => n === 'tasks-web' || n === 'testing-web')).toBe(true);
  expect(state.local).toBe(0);
  expect(state.session).toBe(0);
  await clean(page, seen);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the way in, the fleet and a repository are accessible in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await fakePicker(page, exportFiles());
    await page.goto(pageUrl());
    const axe = async (what: string) => {
      const { violations: found } = await new AxeBuilder({ page }).analyze();
      expect(found.map((v) => `${what}: ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    };
    await axe('way in');
    // Axe is content with a button that does not react, so the colours are compared here.
    const choose = page.getByRole('button', { name: 'Choose folder' });
    const fill = () => choose.evaluate((node) => getComputedStyle(node).backgroundColor);
    const atRest = await fill();
    await choose.hover();
    expect(await fill()).not.toBe(atRest);
    await axe('way in, the button under the pointer');
    await choose.focus();
    await axe('way in, the button under the pointer and with the focus ring');
    await page.getByRole('button', { name: 'Choose folder' }).click();
    await page.getByRole('heading', { name: 'Repositories' }).waitFor();
    await axe('fleet');
    await page.getByRole('button', { name: 'alpha.nvim' }).click();
    await page.getByRole('heading', { name: 'Red cases' }).waitFor();
    await axe('repository');
  });
}

test('the built file names no address in its shell', () => {
  const html = readFileSync(FILE, 'utf8');
  const shell = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  expect(shell).not.toMatch(/https?:\/\//);
});

test('the export of the view is a download made in the page and a copy, under its policy', async ({ page }) => {
  const seen = await watchPage(page);
  await page.addInitScript(() => {
    (window as unknown as { __copied: string[] }).__copied = [];
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: (text: string) => ((window as unknown as { __copied: string[] }).__copied.push(text), Promise.resolve()),
    });
  });
  await fakePicker(page, exportFiles());
  await openExport(page);
  const view = page.getByRole('menubar').getByRole('menuitem', { name: /^View/ });
  await view.click();
  await page.getByRole('menuitem', { name: /^Export/ }).click();
  const menu = page.getByRole('menu', { name: /^Export/ });
  await expect(menu.getByText('Export of: All repositories')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), menu.getByRole('menuitem', { name: 'Save as CSV' }).click()]);
  expect(download.suggestedFilename()).toBe('testing-overview.csv');
  expect(readFileSync(await download.path(), 'utf8').split('\r\n').slice(1, -1).map((l) => l.split(',')[0])).toEqual(['beta.nvim', 'alpha.nvim', 'gamma.nvim']);
  await page.getByRole('button', { name: 'beta.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'beta.nvim' })).toBeVisible();
  await view.click();
  await page.getByRole('menuitem', { name: /^Export/ }).click();
  await menu.getByRole('menuitem', { name: 'Copy as CSV' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Copied.' })).toBeVisible();
  const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  expect(copied[0]?.split('\r\n')[0]).toBe('file,line,status,describe,name,flaky,duration_ms,message,expected,actual');
  await clean(page, seen);
});

test('at the width of a phone no name of a repository breaks in the middle, and one run is one run', async ({ page }) => {
  const seen = await watchPage(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await fakePicker(page, exportFiles());
  await openExport(page);
  const names = page.getByRole('rowheader').getByRole('button');
  await expect(names.first()).toBeVisible();
  // one line each: a range over the text has one rect per line (the button itself always has one)
  const lines = await names.evaluateAll((all) =>
    all.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    }),
  );
  expect(lines).toEqual(lines.map(() => 1));
  await expect(page.getByText('1 run waited')).toBeVisible();
  await clean(page, seen);
});
