// Playwright setup of the tests of the web variant: the `e2e-web` specs open the single-file page from disk in the
// system's Chrome, and `readonly` and `engines` in Playwright's Firefox and WebKit too.

import { defineConfig } from '@playwright/test';

// The single-file page of the web variant, opened from disk. No hub, no server: `pnpm web:build` makes the file first.
// The system's Chrome is used (`channel`), as for the hub's tests. Firefox and WebKit are Playwright's own builds
// (`pnpm exec playwright install firefox webkit`); they run what those engines do differently: the folder input and
// the engine in the page. Without them installed, leave them out with `--project=chrome`.
export default defineConfig({
  testDir: './e2e-web',
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  fullyParallel: false,
  timeout: 30_000,
  reporter: 'list',
  outputDir: 'test-results-web',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'firefox', use: { browserName: 'firefox' }, testMatch: /(readonly|engines)\.spec\.ts/ },
    { name: 'webkit', use: { browserName: 'webkit' }, testMatch: /(readonly|engines)\.spec\.ts/ },
  ],
});
