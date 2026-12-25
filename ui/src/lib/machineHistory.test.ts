import { describe, expect, it } from 'vitest';
import { addUp, byTime, commitLink, dayOf, everyDay, greenShare, historyFrom, runTone, runsFrom } from './machineHistory';

const verdicts = (green: number, red: number, other: number) => ({ green, red, other });
const RAW = {
  since: '2026-01-07',
  totals: { runs: 14, partial_runs: 310, busy_s: 5400, verdicts: verdicts(11, 2, 1) },
  days: [
    { day: '2026-01-10', runs: 10, partial_runs: 300, busy_s: 5000, verdicts: verdicts(8, 1, 1) },
    { day: '2026-01-08', runs: 4, partial_runs: 10, busy_s: 400, verdicts: verdicts(3, 1, 0) },
  ],
  repos: [
    { repo: 'x.nvim', runs: 9, busy_s: 400, verdicts: verdicts(9, 0, 0), last: '2026-01-10T11:02:00Z' },
    { repo: 'y.nvim', runs: 5, busy_s: 5000, verdicts: verdicts(2, 2, 1) },
  ],
  sources: [
    { what: 'here', state: 'read', at: '2026-01-10T12:00:00Z' },
    { what: 'machine', state: 'kept', at: '2026-01-10T07:30:00Z' },
  ],
  gaps: ['other-accounts'],
};

describe('the history of a machine', () => {
  it('is read with its totals, days, repositories and where it comes from', () => {
    const h = historyFrom(RAW);
    expect(h?.totals).toEqual({ runs: 14, partial: 310, busySeconds: 5400, green: 11, red: 2, other: 1 });
    expect(h?.days.map((d) => d.day)).toEqual(['2026-01-10', '2026-01-08']);
    expect(h?.repos[1]).toMatchObject({ repo: 'y.nvim', busySeconds: 5000, last: null });
    expect(h?.sources.map((s) => s.state)).toEqual(['read', 'kept']);
    expect(h?.gaps).toEqual(['other-accounts']);
  });

  it('is null from an engine without it, and a part of another kind breaks nothing', () => {
    for (const none of [undefined, null, 'x', []]) expect(historyFrom(none)).toBeNull();
    const odd = historyFrom({ since: 'yesterday', totals: 7, days: [{ day: '2026-13-40' }, null, { day: 'x' }], repos: [{ runs: 1 }], sources: [{ what: 'moon', state: 'read' }, { what: 'here', state: 'odd' }], gaps: 'x' });
    expect(odd).toEqual({ since: null, totals: { runs: 0, partial: 0, busySeconds: 0, green: 0, red: 0, other: 0 }, days: [], repos: [], sources: [], gaps: [] });
  });

  it('shows every day of the period, and tells a day without a run from one nothing is known of', () => {
    const h = historyFrom(RAW)!;
    const days = everyDay(h, 7, '2026-01-10');
    expect(days.map((d) => d.day.slice(8))).toEqual(['04', '05', '06', '07', '08', '09', '10']);
    expect(days.map((d) => d.runs)).toEqual([0, 0, 0, 0, 4, 0, 10]);
    expect(days.map((d) => d.known)).toEqual([false, false, false, true, true, true, true]);
    // the engine's clock is past midnight and the page's is not: the newest day is not cut off
    expect(everyDay(h, 2, '2026-01-09').map((d) => d.day)).toEqual(['2026-01-09', '2026-01-10']);
    // over the change to summer time a day is neither doubled nor missing
    const spring = everyDay({ ...h, days: [] }, 5, '2026-03-31').map((d) => d.day);
    expect(new Set(spring).size).toBe(5);
    expect(spring[0]).toBe('2026-03-27');
  });

  it('adds machines up, sorts repositories by time and leaves runs without a verdict out of the share', () => {
    const h = historyFrom(RAW)!;
    expect(addUp([h.totals, h.totals])).toMatchObject({ runs: 28, busySeconds: 10800, red: 4 });
    expect(addUp([]).runs).toBe(0);
    expect(byTime(h.repos).map((r) => r.repo)).toEqual(['y.nvim', 'x.nvim']);
    expect(greenShare(h.totals)).toBe(85);
    expect(greenShare({ ...h.totals, green: 0, red: 0 })).toBeNull();
  });

  it('takes the day of the computer that counted them, else the one of the page', () => {
    const late = new Date('2026-01-05T23:30:00Z');
    expect(dayOf(late, '+01:00')).toBe('2026-01-06');
    expect(dayOf(late, '-03:30')).toBe('2026-01-05');
    expect(dayOf(new Date(2026, 0, 5, 0, 30), null)).toBe('2026-01-05');
    expect(dayOf(new Date(2026, 0, 5, 23, 30), 'odd')).toBe('2026-01-05');
  });
});

describe('a page of runs', () => {
  it('is read with what a run may leave out as null, and keeps the cursor as it is', () => {
    const page = runsFrom({
      kind: 'hub.machine-runs',
      status: 'ok',
      runs: [{ at: '2026-01-10T11:02:00Z', kind: 'ci-commit', repo: 'x.nvim', sha: '0123456789ab', verdict: 'clean', duration_s: 212, started_from: 'desk' }, { kind: 'suite', duration_s: 'long' }, 3],
      next: 'opaque==',
    });
    expect(page.runs).toHaveLength(2);
    expect(page.runs[0]).toMatchObject({ kind: 'ci-commit', startedFrom: 'desk', durationS: 212, machine: null });
    expect(page.runs[1]).toMatchObject({ kind: 'suite', repo: null, verdict: null, durationS: null });
    expect(page.next).toBe('opaque==');
  });

  it('is a failure when it is no answer of the hub', () => {
    expect(runsFrom({ kind: 'x', runs: [] }).status).toBe('failed');
    expect(runsFrom({ kind: 'hub.machine-runs', status: 'later' }).status).toBe('failed');
  });

  it('links a commit only on GitHub and only when both names are plain', () => {
    expect(commitLink('owner/x.nvim', '0123456789ab')).toBe('https://github.com/owner/x.nvim/commit/0123456789ab');
    for (const [remote, sha] of [[null, '0123456'], ['owner/x', null], ['owner/x/../y', '0123456'], ['javascript:x', '0123456'], ['owner/x', '0123456?x'], ['owner/x', '012']] as const) {
      expect(commitLink(remote, sha)).toBeNull();
    }
  });

  it('has the tone of the groups of the contract', () => {
    expect(['green', 'clean', 'KNOWN-RED', 'flaky', 'docs-only'].map(runTone)).toEqual(Array(5).fill('green'));
    expect(['red', 'REGRESSION'].map(runTone)).toEqual(['red', 'red']);
    expect(['infra', 'error', null, 'unclassified'].map(runTone)).toEqual(Array(4).fill('unknown'));
  });
});
