import os from 'node:os';
import { readFileSync } from 'node:fs';
import { expect, test } from './fixture';
import { STATE } from './global';
import { PRIORITY_NORMAL } from './priority';

// The hub of the run, and so every engine it starts, runs at normal priority or higher under Windows, even when the
// run was started lower (e2e/priority.ts): a BelowNormal engine gets no CPU on a loaded machine and any wait can fail.

test('the hub of the run does not run below normal priority under Windows', () => {
  test.skip(process.platform !== 'win32', 'the priority is raised under Windows only');
  const { hub } = JSON.parse(readFileSync(STATE, 'utf8')) as { hub?: number };
  expect(hub, 'the setup names the process of the hub').toEqual(expect.any(Number));
  // Higher numbers are lower priorities (BelowNormal 10, Idle 19).
  expect(os.getPriority(hub)).toBeLessThanOrEqual(PRIORITY_NORMAL);
});
