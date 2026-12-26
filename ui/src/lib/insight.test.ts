import { describe, expect, it } from 'vitest';
import type { Case, History, Metrics } from './contract';
import { caseCopy, messageGroups, messageKey, redRows, verdictCounts, weekMinutes, wholeKinds } from './insight';

const metrics = (first: string, days: [string, number][]): Metrics => ({
  runs: 0,
  minutes: 0,
  first,
  last: '2026-11-30T23:30:00Z',
  backfilled: 0,
  kinds: [],
  days: days.map(([day, minutes]) => ({ day, runs: 1, minutes })),
  cache: { selected: 0, cached: 0, ran: 0, hit_rate: null },
  pushes: null,
  runs_per_push: null,
});

const kind = (k: Metrics['kinds'][number]['kind'], verdicts: [string, number][]): Metrics['kinds'][number] => ({
  kind: k,
  runs: 1,
  minutes: 1,
  median_s: 1,
  wait_minutes: 0,
  waited: 0,
  verdicts: verdicts.map(([verdict, n]) => ({ verdict, n })),
});

describe('a week against the week before', () => {
  it('adds the seven days that end at the last run, and the seven before them', () => {
    const m = metrics('2026-11-01T00:00:00Z', [
      ['2026-11-16', 100],
      ['2026-11-17', 1],
      ['2026-11-23', 2],
      ['2026-11-24', 4],
      ['2026-11-30', 8],
    ]);
    expect(weekMinutes(m)).toEqual({ minutes: 12, previous: 3 });
  });

  it('compares nothing when the log does not reach over the whole week before', () => {
    expect(weekMinutes(metrics('2026-11-18T00:00:00Z', [['2026-11-18', 5]]))?.previous).toBeNull();
    expect(weekMinutes(metrics('2026-11-17T23:00:00Z', [['2026-11-18', 5]]))?.previous).toBe(5);
  });
});

describe('the verdicts in groups', () => {
  it('leaves the runs of single files out and never counts an unknown word as green', () => {
    const kinds = [
      kind('suite', [['green', 2], ['red', 1]]),
      kind('suite-partial', [['red', 50]]),
      kind('ci-commit', [['clean', 3], ['regression', 1], ['known-red', 2], ['flaky', 1], ['something new', 4]]),
    ];
    expect(verdictCounts(wholeKinds(kinds))).toEqual([
      { group: 'green', n: 5 },
      { group: 'flaky', n: 1 },
      { group: 'known', n: 2 },
      { group: 'new', n: 1 },
      { group: 'red', n: 1 },
      { group: 'none', n: 4 },
    ]);
  });
});

const redCase = (id: string, message: string | null, line: number | null = 3): Case =>
  ({ id, file: 'TESTS/a_spec.lua', line, status: 'fail', message }) as Case;

describe('messages that repeat', () => {
  it('are told alike without paths and numbers', () => {
    expect(messageKey('<REPO>/lua/a.lua:40: cannot open <HOME>\\x\\y.txt\nstack')).toBe(messageKey('<REPO>/lua/b.lua:7: cannot open <HOME>/z'));
    expect(messageKey('the case ran longer than 5000 ms')).toBe(messageKey('the case ran longer than 30 ms'));
    expect(messageKey('expected true')).not.toBe(messageKey('expected false'));
  });

  it('are grouped only when more than one case shares them, with every place', () => {
    const groups = messageGroups([
      redCase('a', 'took 5 ms', 1),
      redCase('b', 'alone'),
      redCase('c', 'took 70 ms', null),
      redCase('d', null),
      redCase('e', null),
    ]);
    expect(groups).toEqual([
      {
        title: 'took 5 ms',
        n: 2,
        places: ['TESTS/a_spec.lua:1', 'TESTS/a_spec.lua'],
        copy: 'took 5 ms\nTESTS/a_spec.lua:1\nTESTS/a_spec.lua',
      },
    ]);
  });

  it('copies no hidden character that the page would not show', () => {
    const hidden = String.fromCodePoint(0x202e);
    const text = caseCopy(redCase('a', `one${hidden}two\nthree`));
    expect(text).not.toContain(hidden);
    expect(text.split('\n')).toHaveLength(4);
  });

  it('hands over a case with its id, message and place', () => {
    expect(caseCopy(redCase('a::b', 'boom'))).toBe('a::b\nboom\nTESTS/a_spec.lua:3');
    expect(caseCopy(redCase('a::b', null, null))).toBe('a::b\nTESTS/a_spec.lua');
  });
});

describe('the cases red most often', () => {
  it('carry what the runs and the last result say about them', () => {
    const run = (ts: string, sha: string | null, red: string[]) => ({ ts, sha, red }) as History['runs'][number];
    const history = {
      runs: [run('2026-11-01T10:00:00Z', 'aaa', ['x']), run('2026-11-03T10:00:00Z', 'ccc', ['x']), run('2026-11-02T10:00:00Z', 'bbb', ['x'])],
      stats: { flaky: ['x'], red_top: [{ id: 'x', n: 3 }, { id: 'y', n: 1 }] },
    } as unknown as History;
    expect(redRows(history, [redCase('x', 'boom')])).toEqual([
      { id: 'x', n: 3, flaky: true, lastSeen: '2026-11-03T10:00:00Z', copy: 'x\nboom\ncommit ccc' },
      { id: 'y', n: 1, flaky: false, lastSeen: null, copy: 'y' },
    ]);
    // the message of a case that is not red in the last result (a skip and its reason) is not taken along
    const skipped = { ...redCase('x', 'no tool here'), status: 'skip' as const };
    expect(redRows(history, [skipped])[0]?.copy).toBe('x\ncommit ccc');
  });
});

describe('messages with nothing to compare', () => {
  it('does not group messages that are only a path or a number', () => {
    expect(messageGroups([redCase('a', '/tmp/one.lua'), redCase('b', 'C:\\other\\two.lua'), redCase('c', '12: 34'), redCase('d', '56: 78')])).toEqual([]);
  });
});
