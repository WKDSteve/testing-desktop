import { describe, expect, it } from 'vitest';
import { askAll, commitCiFrom, type CommitCi } from './commits';
import { readCommitsLink } from './runlink';

const PAIR = `pair=${'a'.repeat(32)}`;
const URL = 'https://github.com/WKDSteve/x/actions/runs/7';
const ok = (state: string, more: object = {}) => ({ status: 'ok', ci: { state, url: URL, guard: null, os: {}, ...more } });

describe('readCommitsLink', () => {
  it('reads the commits beside the pairing code, each once', () => {
    expect(readCommitsLink(`#${PAIR}&commits=lib.nvim:abc1234,my_app:ABCDEF12,lib.nvim:abc1234`)).toEqual([
      { repo: 'lib.nvim', sha: 'abc1234' },
      { repo: 'my_app', sha: 'abcdef12' },
    ]);
  });

  it('takes the longest list `open --commits` writes', () => {
    const full = Array.from({ length: 20 }, (_, i) => `testing-desktop:${String(i).padStart(40, '0')}`).join(',');
    expect(readCommitsLink(`#${PAIR}&commits=${full}`)).toHaveLength(20);
  });

  it('drops the whole link when one part has another form', () => {
    for (const bad of ['', 'x', 'a:abc123', 'a:abc12345z', '..:abc1234', '-a:abc1234', 'a%20b:abc1234', 'a:abc1234,', Array(21).fill('a:abc1234').join(',')]) {
      expect(readCommitsLink(`#commits=${bad}`), bad).toBeNull();
    }
    expect(readCommitsLink(`#${PAIR}`)).toBeNull();
  });
});

describe('commitCiFrom', () => {
  it('shows the state, the run and the systems the engine named', () => {
    expect(commitCiFrom(ok('failure', { os: { ubuntu: 'success', windows: 'failure', macos: null } }))).toEqual({
      kind: 'ok',
      state: 'failure',
      tone: 'red',
      link: URL,
      refused: false,
      systems: [
        { system: 'ubuntu', tone: 'green' },
        { system: 'windows', tone: 'red' },
      ],
    });
  });

  it('never makes a state it does not know green, and links only to a run', () => {
    expect(commitCiFrom(ok('splendid', { url: 'https://evil.example/' }))).toMatchObject({ state: 'unknown', tone: 'unknown', link: null });
    expect(commitCiFrom(ok('no_run'))).toMatchObject({ tone: 'skipped' });
    expect(commitCiFrom(ok('failure', { guard: 'refused' }))).toMatchObject({ refused: true });
    expect(commitCiFrom({ status: 'unknown_commit', ci: null })).toEqual({ kind: 'unknown_commit' });
    expect(commitCiFrom(null).kind).toBe('failed');
  });
});

describe('askAll', () => {
  it('asks two at a time, each once, and says what went wrong with one without losing the others', async () => {
    let running = 0;
    let most = 0;
    const asked: string[] = [];
    const got: Record<number, CommitCi> = {};
    const commits = ['1111111', '2222222', '3333333', '4444444'].map((sha) => ({ repo: 'a', sha }));
    await askAll(
      [...commits, { repo: 'gone', sha: '5555555' }],
      [{ name: 'a', key: 'k' }],
      async (key, sha) => {
        asked.push(`${key} ${sha}`);
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, 1));
        running--;
        if (sha === '2222222') throw new Error('no answer');
        return ok('success');
      },
      (i, ci) => (got[i] = ci),
    );
    expect(most).toBe(2);
    expect(asked.sort()).toEqual(['k 1111111', 'k 2222222', 'k 3333333', 'k 4444444']);
    expect([0, 1, 2, 3, 4].map((i) => got[i]?.kind)).toEqual(['ok', 'failed', 'ok', 'ok', 'no_repo']);
  });

  it('asks the next repository of the same name when the first does not know the commit', async () => {
    const got: CommitCi[] = [];
    await askAll(
      [{ repo: 'a', sha: '1111111' }],
      [
        { name: 'a', key: 'one' },
        { name: 'a', key: 'two' },
      ],
      async (key) => (key === 'one' ? { status: 'unknown_commit', ci: null } : ok('success')),
      (_, ci) => got.push(ci),
    );
    expect(got.map((c) => c.kind)).toEqual(['ok']);
  });
});
