// The browsers of the web tests, without a browser: what runs with and without Firefox and WebKit, here and on a CI.

import { describe, expect, it } from 'vitest';
import config from '../playwright.web.config';
import { chooseBrowsers, onCi, type OwnBrowser } from './webProjects';

const BOTH: OwnBrowser[] = [
  { name: 'firefox', executable: '/browsers/firefox-1/firefox' },
  { name: 'webkit', executable: '/browsers/webkit-1/pw_run' },
];

/** A machine on which exactly the given programs exist. */
const machine = (installed: string[], env: Record<string, string | undefined> = {}) => ({
  env,
  exists: (path: string) => installed.includes(path),
});

describe('chooseBrowsers', () => {
  it('runs every browser that is installed and says nothing', () => {
    const choice = chooseBrowsers(BOTH, machine(BOTH.map((b) => b.executable)));
    expect(choice).toEqual({ run: ['firefox', 'webkit'], skipped: [] });
  });

  it('leaves a browser out locally when its program is not there, with one line that names it and the reason', () => {
    const choice = chooseBrowsers(BOTH, machine(['/browsers/webkit-1/pw_run']));
    expect(choice.run).toEqual(['webkit']);
    expect(choice.skipped.map((s) => s.name)).toEqual(['firefox']);
    const line = choice.skipped[0]?.line ?? '';
    expect(line.startsWith('n/a  firefox: ')).toBe(true);
    expect(line).toContain('/browsers/firefox-1/firefox');
    expect(line).toContain('its tests did not run');
    expect(line).toContain('playwright install firefox');
    expect(line).not.toContain('\n');
  });

  it('leaves both out on a machine with neither', () => {
    const choice = chooseBrowsers(BOTH, machine([]));
    expect(choice.run).toEqual([]);
    expect(choice.skipped.map((s) => s.name)).toEqual(['firefox', 'webkit']);
  });

  it('leaves nothing out on a CI: a browser that is missing there fails its tests', () => {
    for (const env of [{ CI: 'true' }, { CI: '1' }, { GITHUB_ACTIONS: 'true' }]) {
      expect(chooseBrowsers(BOTH, machine([], env))).toEqual({ run: ['firefox', 'webkit'], skipped: [] });
    }
  });

  it('takes a path Playwright could not name as not installed', () => {
    const choice = chooseBrowsers([{ name: 'webkit', executable: '' }], machine(['']));
    expect(choice.run).toEqual([]);
    expect(choice.skipped[0]?.line).toContain('no path');
  });
});

describe('onCi', () => {
  it('reads CI and GITHUB_ACTIONS, and an empty or switched-off value as local', () => {
    expect(onCi({})).toBe(false);
    expect(onCi({ CI: '' })).toBe(false);
    expect(onCi({ CI: '0' })).toBe(false);
    expect(onCi({ CI: 'false' })).toBe(false);
    expect(onCi({ CI: 'true' })).toBe(true);
    expect(onCi({ GITHUB_ACTIONS: 'true' })).toBe(true);
  });
});

describe('the projects of playwright.web.config.ts', () => {
  it('always hold Chrome, first and for every spec', () => {
    const [chrome] = config.projects ?? [];
    expect(chrome?.name).toBe('chrome');
    expect(chrome?.testMatch).toBeUndefined();
  });

  it('hold no browser but Chrome, Firefox and WebKit, the two own ones only for readonly and engines', () => {
    for (const project of (config.projects ?? []).slice(1)) {
      expect(['firefox', 'webkit']).toContain(project.name);
      expect(String(project.testMatch)).toBe(String(/(readonly|engines)\.spec\.ts/));
    }
  });

  it('give a second try to Firefox alone', () => {
    for (const project of config.projects ?? []) expect(project.retries ?? 0, project.name).toBe(project.name === 'firefox' ? 1 : 0);
    expect(config.retries ?? 0).toBe(0);
  });

  it('run at normal priority, as the tests of the hub do', () => {
    expect(config.globalSetup).toBe('./build/testPriority.ts');
  });
});
