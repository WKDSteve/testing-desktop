// `test` and `expect` of the e2e tests: Playwright's, with a browser that is started once more when it closed while it
// started (./launch.ts), and the log of the hub in the results of a test that failed (./hublog.ts). The options of the
// config (`channel`, `headless`, `launchOptions`) are used as Playwright itself uses them.

import { existsSync, readFileSync } from 'node:fs';
import { test as base } from '@playwright/test';
import { STATE } from './global';
import { keepHubLog } from './hublog';
import { launchWithRetry } from './launch';

/** The folder of the hub of this run, as the global setup wrote it; `null` before it did. */
function hubRoot(): string | null {
  if (!existsSync(STATE)) return null;
  const root = (JSON.parse(readFileSync(STATE, 'utf8')) as { root?: unknown }).root;
  return typeof root === 'string' ? root : null;
}

export { expect, type Page } from '@playwright/test';

export const test = base.extend<{ hubLog: void }>({
  hubLog: [
    async ({}, use, testInfo) => {
      await use();
      await keepHubLog(testInfo, hubRoot());
    },
    { auto: true },
  ],
  browser: [
    async ({ playwright, browserName, headless, channel, launchOptions }, use) => {
      const browser = await launchWithRetry(
        () => playwright[browserName].launch({ ...launchOptions, headless, channel }),
        (line) => console.warn(line),
      );
      await use(browser);
      await browser.close();
    },
    { scope: 'worker' },
  ],
});
