import os from 'node:os';
import { expect, it } from 'vitest';

it.runIf(process.platform === 'win32')('a worker of the unit tests runs at normal priority, however the run was started', () => {
  expect(os.getPriority(0)).toBeLessThanOrEqual(os.constants.priority.PRIORITY_NORMAL);
});
