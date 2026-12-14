// The environment the browser tests give the engine's runs and their hub, checked without a hub: inside a heavy run of
// `testing ci commit` the runs of the tests are still runs of their own, counted in the tests' metrics file.

import { describe, expect, it } from 'vitest';
import { env, ownRunEnv } from './hub';

const heavy = { PATH: 'the path', TESTING_HEAVY_RUN: 'outer-run' };

describe('the environment of the runs of the browser tests', () => {
  it('drops the mark of an outer heavy run, so a fixture run writes its metrics', () => {
    const out = ownRunEnv({ CI: 'true', TESTING_METRICS_FILE: 'm.jsonl' }, heavy);
    expect(out).not.toHaveProperty('TESTING_HEAVY_RUN');
    expect(out).toMatchObject({ PATH: 'the path', CI: 'true', TESTING_METRICS_FILE: 'm.jsonl' });
  });

  it('drops it for the hub too, whose runs count in the tests metrics file', () => {
    const out = env('/tmp/e2e-x/config', heavy);
    expect(out).not.toHaveProperty('TESTING_HEAVY_RUN');
    expect(out['TESTING_METRICS_FILE']).toMatch(/e2e-x[\\/]metrics\.jsonl$/);
    expect(out['PATH']).toBe('the path');
  });
});
