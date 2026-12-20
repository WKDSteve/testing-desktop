// `test` and `expect` of the e2e tests: Playwright's, with a browser that is started once more when it closed while it
// started (./launch.ts), and the log of the hub in the results of a test that failed (./hublog.ts). The options of the
// config (`channel`, `headless`, `launchOptions`) are used as Playwright itself uses them.

import { existsSync, readFileSync } from 'node:fs';
import { test as base } from './load-guard';
import { STATE } from './global';
import { keepHubLog } from './hublog';
import { launchWithRetry } from './launch';

/** The folder of the hub of this run and its session token, as the global setup wrote them; no folder before it did. */
function hubOfRun(): { root: string | null; secrets: string[] } {
  if (!existsSync(STATE)) return { root: null, secrets: [] };
  const state = JSON.parse(readFileSync(STATE, 'utf8')) as { root?: unknown; token?: unknown };
  return {
    root: typeof state.root === 'string' ? state.root : null,
    secrets: typeof state.token === 'string' ? [state.token] : [],
  };
}

export { expect, isMachineFault, type Page } from './load-guard';

export const test = base.extend<{ hubLog: void }>({
  hubLog: [
    async ({}, use, testInfo) => {
      await use();
      const { root, secrets } = hubOfRun();
      await keepHubLog(testInfo, root, secrets);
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
