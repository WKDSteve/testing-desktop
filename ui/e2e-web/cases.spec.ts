// The editor of the test cases in the web variant: a folder the person chose (a fake of File System Access the page may
// write), the editor of the hub over it, and the core the file carries as WebAssembly. Nothing reaches the network.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { caseFiles, fakeWritablePicker, pageUrl, violations, watchPage, type Watch } from './page';

const item = (page: Page, name: string | RegExp) => page.getByRole('treeitem', { name });
const said = (page: Page) => page.locator('section.editor > [role="status"]');
const onDisk = (page: Page, path: string) => page.evaluate((p) => (window as unknown as { __cases: { get(p: string): string | null } }).__cases.get(p), path);

async function clean(page: Page, seen: Watch): Promise<void> {
  expect(seen.requests).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
}

async function openCases(page: Page): Promise<void> {
  await page.goto(pageUrl());
  await page.getByRole('button', { name: 'Choose a folder of test cases' }).click();
  await expect(page.getByRole('heading', { name: /my-repo/ })).toBeVisible();
}

test('the test cases of a chosen folder open in the editor, and a change is saved there through the core', async ({ page }) => {
  const seen = await watchPage(page);
  await fakeWritablePicker(page, caseFiles());
  await openCases(page);
  expect(await page.evaluate(() => (window as unknown as { __pickerOptions: unknown[] }).__pickerOptions)).toEqual([
    { id: 'testing-web-cases', mode: 'readwrite' },
  ]);
  // the files of TESTS/cases, not the README beside it
  await expect(item(page, /^sign-in/).first()).toBeVisible();
  await expect(item(page, /^login/).first()).toBeVisible();
  await expect(page.getByText('README.md')).toHaveCount(0);

  await item(page, /^sign-in/).first().click();
  await page.getByRole('textbox', { name: 'Note of step 1' }).fill('written in the browser');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(said(page)).toContainText('sign-in.case.json saved.');
  const text = await onDisk(page, 'TESTS/cases/sign-in.case.json');
  expect(text).toContain('{"open":"http://127.0.0.1:8080/login","note":"written in the browser"}');
  // the canonical form the core writes: two spaces, one step a line, a newline at the end
  expect(text).toMatch(/^\{\n {2}"schema": "testing-case\/1",\n/);
  expect(text?.endsWith('\n')).toBe(true);
  await clean(page, seen);
});

test('the core marks a problem before anything is saved, and a file changed behind the page is not written over', async ({ page }) => {
  const seen = await watchPage(page);
  await fakeWritablePicker(page, caseFiles());
  await openCases(page);
  await item(page, /^sign-in/).first().click();
  // an app that is no name the core takes, marked at its field by the core in the page (WebAssembly)
  const app = page.locator('details.more-head > .grid > .cell:first-child input');
  await app.fill('not an app');
  await expect(page.getByText('The core finds problems: 1. They are marked where they are.')).toBeVisible();
  await expect(app).toHaveAttribute('aria-invalid', 'true');
  await app.fill('demo-app');
  await expect(page.getByText('The core finds no problem.')).toBeVisible();

  await page.evaluate(() => {
    const cases = (window as unknown as { __cases: { get(p: string): string | null; set(p: string, t: string): void } }).__cases;
    const path = 'TESTS/cases/sign-in.case.json';
    cases.set(path, (cases.get(path) ?? '').replace('Sign in with a known user', 'Changed elsewhere'));
  });
  await page.getByRole('textbox', { name: 'Note of step 1' }).fill('mine');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('group').filter({ hasText: 'Read the file again' })).toBeVisible();
  expect(await onDisk(page, 'TESTS/cases/sign-in.case.json')).toContain('Changed elsewhere');
  await clean(page, seen);
});

test('back from the editor is the way in again', async ({ page }) => {
  const seen = await watchPage(page);
  await fakeWritablePicker(page, caseFiles());
  await openCases(page);
  await page.getByRole('button', { name: /Choose another folder/ }).click();
  await expect(page.getByRole('heading', { name: 'Open an export folder' })).toBeVisible();
  await clean(page, seen);
});

// Where the first case of a folder goes: what a CI runs is TESTS/cases, never the root of a repository.
for (const { chosen, holds, first } of [
  { chosen: 'my-repo', holds: ['README.md'], first: 'TESTS/cases/first.case.json' },
  { chosen: 'my-repo', holds: ['TESTS/sheets_spec.lua'], first: 'TESTS/cases/first.case.json' },
  { chosen: 'TESTS', holds: ['sheets_spec.lua'], first: 'cases/first.case.json' },
  { chosen: 'cases', holds: ['README.md'], first: 'first.case.json' },
  { chosen: 'flows', holds: ['other.case.json'], first: 'first.case.json' },
]) {
  test(`the first case of ${chosen} holding ${holds.join()} is saved as ${first}`, async ({ page }) => {
    const seen = await watchPage(page);
    const files = Object.fromEntries(holds.map((name) => [name, name.endsWith('.json') ? caseFiles()['TESTS/cases/sign-in.case.json']!.replace('"sign-in"', '"other"') : 'x']));
    await fakeWritablePicker(page, files, chosen);
    await page.goto(pageUrl());
    await page.getByRole('button', { name: 'Choose a folder of test cases' }).click();
    await expect(page.getByRole('button', { name: 'New test case' })).toBeVisible();
    const paths = () => page.evaluate(() => (window as unknown as { __cases: { paths(): string[] } }).__cases.paths());
    // looking at a folder writes nothing into it
    expect(await paths()).toEqual(holds);

    await page.getByRole('button', { name: 'New test case' }).click();
    await page.getByRole('textbox', { name: /^Id/ }).fill('first');
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(said(page)).toContainText('first.case.json created.');
    expect(await paths()).toEqual([...holds, first].sort());
    await expect(item(page, /^first/).first()).toBeVisible();
    await clean(page, seen);
  });
}
