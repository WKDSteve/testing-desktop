// The log of the hub goes with a red test into its results, and only with a red one.

import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempRoot } from './cleanup';
import { hubLog, keepHubLog, type Outcome } from './hublog';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A folder of a hub, with a log in it unless `log` is false. */
function hubRoot(log = true): string {
  const root = tempRoot('hublog-test');
  made.push(root);
  if (log) writeFileSync(hubLog(root), 'engine: the engine could not answer\n');
  return root;
}

/** A test's info that ended with `status`, and what was attached to it. */
function outcome(status: string, expectedStatus = 'passed'): Outcome & { attached: { name: string; path: string; contentType: string }[] } {
  const attached: { name: string; path: string; contentType: string }[] = [];
  return {
    status,
    expectedStatus,
    attached,
    attach: async (name, options) => {
      attached.push({ name, ...options });
    },
  };
}

describe('the log of the hub of the browser tests', () => {
  it('is attached to a test that failed or timed out', async () => {
    for (const status of ['failed', 'timedOut', 'interrupted']) {
      const root = hubRoot();
      const info = outcome(status);
      expect(await keepHubLog(info, root)).toBe(true);
      expect(info.attached).toEqual([{ name: 'hub-log', path: hubLog(root), contentType: 'text/plain' }]);
    }
  });

  it('is not attached to a test that ended as expected', async () => {
    const root = hubRoot();
    const passed = outcome('passed');
    expect(await keepHubLog(passed, root)).toBe(false);
    // a test that is meant to fail and fails ended as expected too
    const meant = outcome('failed', 'failed');
    expect(await keepHubLog(meant, root)).toBe(false);
    expect([...passed.attached, ...meant.attached]).toEqual([]);
  });

  it('is not attached when there is no hub or no log', async () => {
    const info = outcome('failed');
    expect(await keepHubLog(info, null)).toBe(false);
    expect(await keepHubLog(info, hubRoot(false))).toBe(false);
    expect(info.attached).toEqual([]);
  });

  it('lies in the folder of the hub', () => {
    expect(hubLog(join('x', 'e2e-1'))).toBe(join('x', 'e2e-1', 'hub.log'));
  });
});
