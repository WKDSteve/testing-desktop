// What the build tells the page about itself: only values of the shape they should have, and the real files of this
// repository give a pin for the kit and for the engine.
import { describe, expect, it } from 'vitest';
import engineLock from '../../../engine.lock?raw';
import packageJson from '../../package.json?raw';
import pnpmLock from '../../pnpm-lock.yaml?raw';
import { buildInfo, kitPin, lockValues } from './buildInfo';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const files = {
  engineLock: `# The engine\nrepo       = https://github.com/example/engine\ncommit     = ${A}\nlib_repo   = https://github.com/example/lib\nlib_commit = ${B}\n`,
  packageJson: '{ "dependencies": { "appkit-ui": "github:WKDSteve/appkit#v0.121.0&path:ui-kit" } }',
  pnpmLock: `  appkit-ui@https://codeload.github.com/WKDSteve/appkit/tar.gz/${C}#path:ui-kit:\n`,
};

describe('buildInfo', () => {
  it('knows the pins and nothing of a release on a developer machine', () => {
    expect(buildInfo({}, files)).toEqual({
      commit: null,
      date: null,
      channel: null,
      tag: null,
      buildNumber: null,
      kit: { version: 'v0.121.0', commit: C },
      engine: { repo: 'https://github.com/example/engine', commit: A },
      lib: { repo: 'https://github.com/example/lib', commit: B },
    });
  });

  it('takes what the workflow says', () => {
    const env = { APP_COMMIT: C, APP_DATE: '2026-12-24T20:01:00Z', APP_CHANNEL: 'latest', APP_TAG: 'v1.2.3', APP_BUILD_NUMBER: '512' };
    expect(buildInfo(env, files)).toMatchObject({ commit: C, date: '2026-12-24T20:01:00Z', channel: 'latest', tag: 'v1.2.3', buildNumber: '512' });
  });

  it('takes no value of another shape', () => {
    const env = {
      APP_COMMIT: 'dev',
      APP_DATE: 'today',
      APP_CHANNEL: '../../x',
      APP_TAG: 'v1/../x',
      APP_BUILD_NUMBER: '5; rm',
    };
    expect(buildInfo(env, files)).toMatchObject({ commit: null, date: null, channel: null, tag: null, buildNumber: null });
    const bad = { ...files, engineLock: 'repo = http://example.com/x\ncommit = abc\nlib_repo = javascript:alert(1)\n' };
    expect(buildInfo({}, bad)).toMatchObject({ engine: { repo: null, commit: null }, lib: { repo: null, commit: null } });
  });

  it('reads the lines of engine.lock and no comment', () => {
    expect(lockValues('# commit = x\n\ncommit = abc\r\nnote without a value\n')).toEqual({ commit: 'abc' });
  });

  it('finds no pin where there is none', () => {
    expect(kitPin('{}', '')).toEqual({ version: null, commit: null });
  });

  it('finds the pins in the files of this repository', () => {
    const real = buildInfo({}, { engineLock, packageJson, pnpmLock });
    expect(real.kit.version).toMatch(/^v\d+\.\d+\.\d+$/);
    for (const commit of [real.kit.commit, real.engine.commit, real.lib.commit]) expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(real.engine.repo).toBe('https://github.com/WKDSteve/testing.nvim');
    expect(real.lib.repo).toBe('https://github.com/WKDSteve/lib.nvim');
  });
});
