// The menu bar from the tests: the tab View names the view that is shown ("View, current: All repositories"), so it is
// found by the start of its name; the stepped run and the release sit in its submenu Runs and release
// (src/lib/viewTabMenu.ts).
import type { Locator, Page } from '@playwright/test';

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The tab of the bar named `name`, with or without the word of its `current`. */
export const menuTab = (page: Page, name: string): Locator =>
  page.getByRole('menubar').getByRole('menuitem', { name: new RegExp(`^${escape(name)}(,|$)`) });

/** A submenu of the open menu, with or without the word of its `current`. */
export const submenu = (page: Page, name: string): Locator =>
  page.getByRole('menuitem', { name: new RegExp(`^${escape(name)}(,|$)`) });

/** The views of the submenu Runs and release. */
const IN_RUNS = ['Step by step', 'Release a commit for the runner…'];

/** Open the tab View and choose the view `name`, in the submenu it sits in. */
export async function chooseView(page: Page, name: string): Promise<void> {
  await menuTab(page, 'View').click();
  if (IN_RUNS.includes(name)) await submenu(page, 'Runs and release').click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}
