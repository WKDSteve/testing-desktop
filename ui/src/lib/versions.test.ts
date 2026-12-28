// The window "Versions": the build and what the hub or the export says, as the data of the kit's panel.
import { versionsGroups } from 'appkit-ui/versions';
import { describe, expect, it } from 'vitest';
import type { BuildInfo } from './buildInfo';
import { textsOf } from './i18n';
import './i18n-versions';
import type { About } from './source';
import { labelsOf, systemOf, versionsOf } from './versions';
import { askedOfExport, askedOfHub, type VersionsAsked } from './versionsAsked';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const build: BuildInfo = {
  commit: C,
  date: '2026-12-24T20:01:00Z',
  channel: 'latest',
  tag: null,
  buildNumber: '512',
  kit: { version: 'v0.123.0', commit: B },
  engine: { repo: 'https://github.com/WKDSteve/testing.nvim', commit: A },
  lib: { repo: 'https://github.com/WKDSteve/lib.nvim', commit: B },
};
const about = (over: Partial<About> = {}): About => ({
  app: 'testing-desktop',
  version: '0.1.0',
  engine: { version: '0.9.0', git: A.slice(0, 7), nvim: '0.12.2' },
  engineProblem: null,
  reads: { stateDir: null, areas: null, tasksVault: null },
  ci: null,
  ...over,
});
const t = textsOf('en');
const of = (asked: VersionsAsked) => versionsOf(asked, build, null, t);
/** The rows of the engine and its note, as the panel shows them. */
const engineOf = (asked: VersionsAsked) => {
  const group = versionsGroups(of(asked), labelsOf(asked, t)).find((g) => g.key === 'engine-0');
  return { rows: Object.fromEntries((group?.rows ?? []).map((r) => [r.label, r.value])), note: group?.note };
};

describe('the window "Versions"', () => {
  it('puts the build and the answer of the hub together', () => {
    const v = versionsOf(askedOfHub(about(), 'desktop'), build, 'Windows', t);
    expect(v.app).toEqual({
      name: 'testing-desktop',
      version: '0.1.0',
      commit: C,
      buildNumber: '512',
      date: '2026-12-24T20:01:00Z',
      channel: 'latest',
      tag: null,
      repo: 'https://github.com/WKDSteve/testing-desktop',
    });
    expect(v.parts.map((p) => [p.name, p.version, p.commit])).toEqual([
      ['appkit', 'v0.123.0', B],
      ['lib.nvim', null, B],
    ]);
    expect(v.env).toEqual({ variant: 'desktop', os: 'Windows', arch: null });
    const engine = engineOf(askedOfHub(about(), 'desktop'));
    expect(engine.rows).toMatchObject({ Running: 'aaaaaaa', Pinned: 'aaaaaaa', Version: '0.9.0', 'Runs in': 'Neovim 0.12.2' });
    expect(engine.note?.state).toBe('same');
  });

  it('shows that another engine answers than the one of the build', () => {
    const other = askedOfHub(about({ engine: { version: '0.9.1', git: B.slice(0, 7), nvim: '0.12.2' } }), 'desktop');
    expect(engineOf(other).note).toEqual({ state: 'differs', text: 'The engine that answers is not the one this build was tested with.' });
  });

  it('says why no engine answers, that the hub does not, and that one answers without a commit', () => {
    const running = (a: About | null) => engineOf(askedOfHub(a, 'desktop')).rows['Running'];
    expect(running(about({ engine: null, engineProblem: 'engine_timeout' }))).toBe('does not answer (engine_timeout)');
    expect(running(about({ engine: null }))).toBe('no engine answers');
    expect(running(null)).toBe('the hub does not answer');
    expect(running(about({ engine: { version: '0.9.0', git: null, nvim: null } }))).toBe('answers, but names no commit');
    // the build and the pins are there all the same
    expect(of(askedOfHub(null, 'desktop')).app).toMatchObject({ version: null, commit: C });
  });

  it('speaks of the engine that wrote the export where no engine runs', () => {
    const web = engineOf(askedOfExport({ version: '0.9.0', git: B.slice(0, 7), nvim: '0.12.2' }, 'web'));
    expect(web.rows).toMatchObject({ 'Wrote the export': 'bbbbbbb', Pinned: 'aaaaaaa' });
    expect(web.rows).not.toHaveProperty('Running');
    expect(web.note).toEqual({ state: 'differs', text: 'The engine that wrote the export is not the one this page was tested with.' });
    // no folder is open yet: nothing is made up, and nothing "does not answer"
    expect(engineOf(askedOfExport(null, 'web')).rows['Wrote the export']).toBe('unknown');
    expect(of(askedOfExport(null, 'web')).app).toMatchObject({ name: 'testing-web', version: null });
  });

  it('takes the version and the number of the build of the phone from its app', () => {
    const v = of({ ...askedOfHub(about(), 'mobile'), version: '0.1.0', buildNumber: '100398' });
    expect(v.app).toMatchObject({ name: 'testing mobil', version: '0.1.0', buildNumber: '100398' });
    // the version of the hub is not the one of the app on the phone
    expect(askedOfHub(about({ version: '9.9.9' }), 'mobile').version).toBeNull();
  });

  it('names a system only where the browser does', () => {
    expect(systemOf({ userAgentData: { platform: 'Windows' } })).toBe('Windows');
    for (const nav of [{}, { userAgentData: {} }, { userAgentData: { platform: '' } }, { userAgentData: { platform: 7 } }]) expect(systemOf(nav)).toBeNull();
  });
});
