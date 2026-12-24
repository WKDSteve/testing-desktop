import { describe, expect, it } from 'vitest';
import { answers, emptyFake, fakeRows, fakesValue, type FakeRow } from './fakes';

const row = (name: string, answer: Partial<FakeRow['answer']> = {}): FakeRow => ({ ...emptyFake(name), answer: { ...emptyFake().answer, ...answer } });

describe('the stand-in programs of a test case', () => {
  it('are a list while none answers, and an object once one does', () => {
    expect(fakesValue([row('git'), row(' gh ')])).toEqual({ value: ['git', 'gh'], faults: {} });
    expect(fakesValue([row('git', { stdout: '2.50\n', exit_code: '1', sleep_ms: ' 20 ' }), row('gh')]).value).toEqual({
      git: { stdout: '2.50\n', exit_code: 1, sleep_ms: 20 },
      gh: {},
    });
    // what is no whole number stays as typed: the core marks it
    expect(fakesValue([row('git', { exit_code: '-1' })]).value).toEqual({ git: { exit_code: '-1' } });
  });

  it('come out of a file and go back as they were, with what the page does not know', () => {
    for (const value of [['git', 'gh'], { git: { stderr: 'no', exit_code: 0, sleep_ms: 5, later: [1] }, 'powershell.exe': {} }]) {
      expect(fakesValue(fakeRows(value)).value).toEqual(value);
    }
    expect(fakeRows('git')).toEqual([]);
    expect(fakeRows(undefined)).toEqual([]);
    expect(fakeRows({ git: 'x' })).toEqual([row('git')]);
    expect(answers(row('git'))).toBe(false);
  });

  it('go when no row has a name, and a row the file cannot hold is named', () => {
    expect(fakesValue([])).toEqual({ value: undefined, faults: {} });
    expect(fakesValue([row(''), row('git')])).toEqual({ value: ['git'], faults: {} });
    expect(fakesValue([row('', { stdout: 'x' }), row('git')]).faults).toEqual({ 0: 'unnamed' });
    expect(fakesValue([row('git', { stdout: 'x' }), row('git')]).faults).toEqual({ 1: 'twice' });
    // in a list the core says so
    expect(fakesValue([row('git'), row('git')])).toEqual({ value: ['git', 'git'], faults: {} });
  });
});
