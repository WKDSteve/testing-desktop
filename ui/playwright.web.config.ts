// Playwright setup of the tests of the web variant: the `e2e-web` specs open the single-file page from disk in the
// system's Chrome, and `readonly` and `engines` in Playwright's Firefox and WebKit too.

import { existsSync } from 'node:fs';
import { defineConfig, firefox, webkit } from '@playwright/test';
import { chooseBrowsers, type OwnBrowser } from './e2e/webProjects';

// The single-file page of the web variant, opened from disk. No hub, no server: `pnpm web:build` makes the file first.
// The system's Chrome is used (`channel`), as for the hub's tests. Firefox and WebKit are Playwright's own builds
// (`pnpm exec playwright install firefox webkit`); they run what those engines do differently: the folder input and
// the engine in the page. Without one of them installed, its project is left out on a developer machine and said in one
// line (`n/a  firefox: ...`): its tests would all fail at launch, at any commit, and a local verdict would say nothing.
// On the CI (`CI` or `GITHUB_ACTIONS` set) nothing is left out, a missing browser is red there. Chrome always runs.
const path = (name: OwnBrowser['name']): string => {
  try {
    return (name === 'firefox' ? firefox : webkit).executablePath();
  } catch {
    return '';
  }
};
const own = chooseBrowsers(
  [
    { name: 'firefox', executable: path('firefox') },
    { name: 'webkit', executable: path('webkit') },
  ],
  { env: process.env, exists: existsSync },
);
// Said once, by the runner: a worker loads this file too, and so does the unit test of the projects.
const runner = process.env['TEST_WORKER_INDEX'] === undefined && process.env['VITEST'] === undefined;
if (runner) for (const { line } of own.skipped) console.log(line);

export default defineConfig({
  testDir: './e2e-web',
  testMatch: /.*\.spec\.ts/,
  // Normal CPU priority, as for the tests of the hub: the browsers of a run started lower inherit it and get no CPU.
  globalSetup: './build/testPriority.ts',
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  // A test that ran out of time says in the log which call the browser did not answer, also when its second try passes.
  reporter: [['list'], ['./e2e/hangReport.ts']],
  outputDir: 'test-results-web',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    // Playwright's Firefox hangs now and then on the self-hosted runner, always in a test after the first folder that came
    // through the input, until the time is up, whatever that is (30 s twice, 60 s once, 2026-12-25; twice since, green on the
    // second try; cause unknown, e2e/hangReport.ts logs what it did not answer). The second try gets a new browser, and
    // the report names such a test `flaky`. The others get one try.
    ...own.run.map((name) => ({
      name,
      use: { browserName: name },
      testMatch: /(readonly|engines)\.spec\.ts/,
      retries: name === 'firefox' ? 1 : 0,
    })),
  ],
});
