// The single file in a browser without `showDirectoryPicker` (Firefox, Safari): a folder comes through an
// `<input webkitdirectory>`, read once, and a saved test case is a download. It runs in Playwright's Firefox and WebKit
// as they are (no picker there) and in Chrome with the picker taken away. No request, no violation of the page's policy.

import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './load-guard';
import { CASES, GOLDEN, pageUrl, RECORDING, violations, watchPage, withoutPicker, type Watch } from './page';

test.use({ locale: 'en-US' });

async function clean(page: Page, seen: Watch): Promise<void> {
  expect(seen.requests).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
}

async function choose(page: Page, button: string, dir: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (await chooser).setFiles(dir);
}

test.beforeEach(async ({ page }) => {
  await withoutPicker(page);
});

test('without the picker an export folder comes through an input, read once', async ({ page }) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  await expect(page.getByText('This browser has no folder picker')).toBeVisible();
  await choose(page, 'Choose folder', GOLDEN);
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await expect(page.getByRole('rowheader')).not.toHaveCount(0);
  await clean(page, seen);
});

test('a recording of a stepped run is played back from the input', async ({ page }) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  await choose(page, 'Choose folder', RECORDING);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The greeting buffer [rpc]');
  await clean(page, seen);
});

test('test cases open from the input, and a save is a download', async ({ page }) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  await expect(page.getByText('This browser cannot write to a folder: Save downloads the file.')).toBeVisible();
  // the fixtures of the core: a folder of cases without TESTS/cases, taken as it is
  await choose(page, 'Choose a folder of test cases', CASES);
  await expect(page.getByRole('note')).toContainText('Save downloads the file');
  await page.getByRole('treeitem', { name: /^float/ }).first().click();
  await page.getByRole('textbox', { name: 'Note of step 1' }).fill('downloaded');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('float.case.json');
  expect(readFileSync(await file.path(), 'utf8')).toContain('"note":"downloaded"');
  await expect(page.locator('section.editor > [role="status"]')).toContainText('float.case.json saved.');
  await clean(page, seen);
});
