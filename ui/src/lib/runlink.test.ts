import { describe, expect, it } from 'vitest';
import { isRepoKey, readRunLink } from './runlink';

// The run a link asks for: only a key of the form the hub takes and a plain file part; anything else is no offer.

const KEY = 'alpha.nvim-356bf237c7fc';

describe('readRunLink', () => {
  it('reads the key and the file next to the pairing code, in any order', () => {
    expect(readRunLink(`#pair=${'a'.repeat(32)}&run=${KEY}&file=config`)).toEqual({ key: KEY, file: 'config' });
    expect(readRunLink(`#file=config&run=${KEY}&pair=${'a'.repeat(32)}`)).toEqual({ key: KEY, file: 'config' });
    expect(readRunLink(`run=${KEY}`)).toEqual({ key: KEY, file: null });
  });

  it('decodes an escaped file part, a path with / included', () => {
    expect(readRunLink(`#run=${KEY}&file=sub%2Fcore_spec`)).toEqual({ key: KEY, file: 'sub/core_spec' });
  });

  it('is no offer without a key, or for a key the hub would refuse', () => {
    expect(readRunLink('')).toBeNull();
    expect(readRunLink(`#pair=${'a'.repeat(32)}`)).toBeNull();
    expect(readRunLink('#file=config')).toBeNull();
    expect(readRunLink('#run=alpha.nvim')).toBeNull();
    expect(readRunLink('#run=..-356bf237c7fc')).toBeNull();
    expect(readRunLink('#run=a%2Fb-356bf237c7fc')).toBeNull();
    expect(readRunLink('#run=alpha-356bf237c7f')).toBeNull();
    expect(readRunLink('#run=alpha-356bf237c7fg')).toBeNull();
    expect(readRunLink(`#run=${'a'.repeat(128)}-356bf237c7fc`)).toBeNull();
  });

  it('drops the whole link for a file part the hub would refuse, never runs the suite in its place', () => {
    for (const file of ['..%2Fetc', '--trust', '%2Fabs', '.hidden', 'a%20b', 'a%3Bb', 'x'.repeat(101)]) {
      expect(readRunLink(`#run=${KEY}&file=${file}`)).toBeNull();
    }
    // a part the route cannot read at all is a file that was asked for too, not the suite
    for (const file of ['con%0Afig', '', '%E0%A4%A', 'a%00b']) {
      expect(readRunLink(`#run=${KEY}&file=${file}`)).toBeNull();
    }
    expect(readRunLink(`#run=${KEY}&file`)).toBeNull();
  });

  it('takes the first of a key twice and ignores parts it does not know', () => {
    expect(readRunLink(`#run=${KEY}&run=other-0123456789ab&cmd=rm&file=a`)).toEqual({ key: KEY, file: 'a' });
  });
});

describe('isRepoKey', () => {
  it('has the form of engine::is_repo_key', () => {
    expect(isRepoKey(KEY)).toBe(true);
    expect(isRepoKey('my-repo.nvim-0123456789AB')).toBe(true);
    expect(isRepoKey('-0123456789ab')).toBe(false);
    expect(isRepoKey('.-0123456789ab')).toBe(false);
    expect(isRepoKey('a b-0123456789ab')).toBe(false);
    expect(isRepoKey(`${'a'.repeat(127)}-0123456789ab`)).toBe(true);
    expect(isRepoKey(`${'a'.repeat(128)}-0123456789ab`)).toBe(false);
  });
});
