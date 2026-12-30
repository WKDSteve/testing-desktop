// The frame of the page from the tests: its menus, its tabs, which are the views (src/lib/views.ts), and the fields of
// the status bar.
import type { Locator, Page } from '@playwright/test';

/** The menu of the bar named `name`. */
export const menuTab = (page: Page, name: string): Locator => page.getByRole('menubar').getByRole('menuitem', { name, exact: true });

/** A submenu of the open menu. */
export const submenu = (page: Page, name: string): Locator => page.getByRole('menuitem', { name, exact: true });

/** The tab of a view: All repositories, Machines, Step by step, Release. */
export const viewTab = (page: Page, name: string): Locator => page.getByRole('tab', { name, exact: true });

/** Go to a view by its tab. */
export const chooseView = (page: Page, name: string): Promise<void> => viewTab(page, name).click();

/** A field of the status bar, by its id. */
export const statusField = (page: Page, id: string): Locator => page.locator(`[data-status="${id}"]`);
