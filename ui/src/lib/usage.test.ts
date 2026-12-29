// The counts of the functions no spec names as the page holds them: the document of the hub folded without trusting it.
import { describe, expect, it } from 'vitest';
import type { RepoDoc } from './contract';
import { sourceLink, usageFindingFrom, usageFrom } from './usage';

const usage = {
  machines: [
    { name: 'DESKTOP', from: '2026-12-01', to: '2026-12-20', sessions: 40, keys: { no_module: 1, not_in_source: 2, ambiguous: 1, calls_not_placed: 7 } },
    { name: 'LAPTOP', from: '2026-11-17', to: '2026-12-17', sessions: 25, keys: {} },
  ],
  unread: ['OLDBOX'],
  omitted: { none: 0, name: 4 },
  functions: [
    { id: 'b#f', file: 'lua/b.lua', line: 3, name: 'f', named_by: 'name', runs: [{ machine: 'LAPTOP', calls: 0, per_session: 0 }] },
    { id: 'a#g', file: 'lua/a.lua', line: 9, name: 'g', named_by: 'none', runs: [{ machine: 'DESKTOP', calls: 12, per_session: 0.3 }] },
  ],
};

describe('usageFrom', () => {
  it('keeps the order of the engine and each number at its machine', () => {
    const u = usageFrom({ status: 'ok', usage });
    expect(u?.functions.map((f) => f.id)).toEqual(['b#f', 'a#g']);
    expect(u?.functions[1]?.runs.get('DESKTOP')).toEqual({ calls: 12, perSession: 0.3 });
    expect(u?.machines[0]?.unplaced).toEqual({ names: 4, calls: 7 });
    expect(u?.unread).toEqual(['OLDBOX']);
    expect(u?.omitted).toEqual({ none: 0, name: 4 });
  });

  it('keeps "did not run" apart from "was not watched"', () => {
    const f = usageFrom({ status: 'ok', usage })?.functions[0];
    expect(f?.runs.get('LAPTOP')?.calls).toBe(0);
    expect(f?.runs.has('DESKTOP')).toBe(false);
  });

  it('is nothing without counts, whatever the reason', () => {
    for (const status of ['no_data', 'unsupported', 'timeout', 'unavailable', 'failed']) expect(usageFrom({ status, usage: null })).toBeNull();
    for (const doc of [null, 'x', [], {}, { status: 'ok' }, { status: 'ok', usage: { machines: 'x', functions: [] } }]) expect(usageFrom(doc)).toBeNull();
  });

  it('takes a machine and a function once: the page tells rows and columns apart by their names', () => {
    const u = usageFrom({ status: 'ok', usage: { ...usage, machines: [...usage.machines, ...usage.machines], functions: [...usage.functions, usage.functions[0]] } });
    expect(u?.machines.map((m) => m.name)).toEqual(['DESKTOP', 'LAPTOP']);
    expect(u?.functions.map((f) => f.id)).toEqual(['b#f', 'a#g']);
  });

  it('leaves out what is no function', () => {
    const functions = [null, { id: 'x' }, { ...usage.functions[1], named_by: 'module' }, { ...usage.functions[1], runs: [null, { calls: 1 }] }];
    const u = usageFrom({ status: 'ok', usage: { ...usage, functions } });
    expect(u?.functions).toHaveLength(1);
    expect(u?.functions[0]?.runs.size).toBe(0);
  });
});

describe('usageFindingFrom', () => {
  it('is the finding, or the word why there is none', () => {
    const finding = { schema: 'testing-finding/1', kind: 'usage', fp: '0131da64ae656bac', title: 'g: no spec names it', class: 'public' };
    expect(usageFindingFrom({ status: 'ok', finding })).toMatchObject({ fp: finding.fp, raw: finding });
    expect(usageFindingFrom({ status: 'refused', finding: null })).toBe('refused');
    expect(typeof usageFindingFrom({ status: 'ok', finding: null })).toBe('string');
    expect(usageFindingFrom(null)).toBe('failed');
  });
});

describe('sourceLink', () => {
  const sha = 'a'.repeat(40);
  const repo = (head: string | null, remote: { repo: string | null; sha: string | null }) => ({ head: { sha: head, branch: 'main', dirty: false }, ci_remote: remote }) as unknown as RepoDoc['repo'];

  it('goes to the line of the commit that is checked out and on GitHub', () => {
    expect(sourceLink(repo(sha, { repo: 'owner/x.nvim', sha }), 'lua/a b.lua', 9)).toBe(`https://github.com/owner/x.nvim/blob/${sha}/lua/a%20b.lua#L9`);
  });

  it('is none when GitHub has another commit, or a name or path is not one', () => {
    expect(sourceLink(repo(sha, { repo: 'owner/x', sha: 'b'.repeat(40) }), 'a.lua', 1)).toBeNull();
    expect(sourceLink(repo(null, { repo: 'owner/x', sha: null }), 'a.lua', 1)).toBeNull();
    for (const name of ['owner', 'owner/..', 'owner/x/y', 'evil.example/x?']) expect(sourceLink(repo(sha, { repo: name, sha }), 'a.lua', 1), name).toBeNull();
    for (const file of ['../a.lua', '/a.lua', 'a//b.lua']) expect(sourceLink(repo(sha, { repo: 'owner/x', sha }), file, 1), file).toBeNull();
  });
});

describe('where the section is', () => {
  it('is on the page of the hub alone: neither the web variant nor the phone names it', () => {
    const detail = Object.values(import.meta.glob('../views/Detail.svelte', { query: '?raw', import: 'default', eager: true }))[0] as string;
    // `hub` is there for the App of the hub's page only
    expect(detail).toMatch(/\{#if import\.meta\.env\.MODE !== 'web' && hub && app\.openKey\}[\s\S]{0,300}import\('\.\/Usage\.svelte'\)/);
  });
});
