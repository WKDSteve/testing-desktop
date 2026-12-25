// The machines of the pool as the page holds them: a document of the hub folded without trusting its shape.
import { describe, expect, it } from 'vitest';
import { busyTime, greenPercent, hasHistory, isOccupied, labelOf, machinesFrom, poolNow, poolSummary, verdictTone } from './machines';

const doc = {
  kind: 'hub.machines',
  status: 'ok',
  stale: false,
  fetched: 1_798_052_400,
  machines: [
    {
      id: 'box1',
      label: 'box1',
      kind: 'ssh',
      state: 'online',
      capabilities: ['linux', 'rust'],
      slots: 1,
      wake: true,
      load: { cpu_percent: 12, mem_free_mb: 4100 },
      current: { what: 'ci commit', repo: 'x.nvim', sha: '0123abcd', since: '2026-12-23T18:58:00Z' },
      last: [{ repo: 'x.nvim', sha: '0123abcd', verdict: 'CLEAN', at: '2026-12-23T18:50:00Z', duration_s: 164 }],
      stats: { runs_7d: 12, busy_s_7d: 4200, green_7d: 11 },
    },
    { id: 'box2', state: 'hibernating' },
  ],
};

describe('machinesFrom', () => {
  it('folds a document of the hub', () => {
    const v = machinesFrom(doc);
    expect(v.status).toBe('ok');
    expect(v.fetched).toBe(1_798_052_400);
    expect(v.machines).toHaveLength(2);
    expect(v.machines[0]?.load).toEqual({ cpuPercent: 12, memFreeMb: 4100 });
    expect(v.machines[0]?.last[0]?.durationS).toBe(164);
  });

  it('keeps a missing part missing and an unknown state unknown', () => {
    const second = machinesFrom(doc).machines[1];
    expect(second?.state).toBe('unknown');
    expect(second?.label).toBe('box2');
    expect([second?.load, second?.current, second?.stats]).toEqual([null, null, null]);
    expect(second?.last).toEqual([]);
  });

  it('reads what is not of the hub as a failure, never as an empty pool', () => {
    for (const bad of [null, 'x', [], {}, { kind: 'hub.about' }]) expect(machinesFrom(bad).status).toBe('failed');
    expect(machinesFrom({ kind: 'hub.machines', status: 'later' }).status).toBe('failed');
  });

  it('carries the word for no list and the stale mark', () => {
    const v = machinesFrom({ kind: 'hub.machines', status: 'timeout', stale: true, fetched: 5, machines: [] });
    expect([v.status, v.stale, v.fetched]).toEqual(['timeout', true, 5]);
  });

  it('drops a machine without an id and numbers that are not counts', () => {
    const v = machinesFrom({ kind: 'hub.machines', status: 'ok', machines: [{ label: 'x' }, { id: 'a', stats: { runs_7d: -1, busy_s_7d: 'x' } }] });
    expect(v.machines).toHaveLength(1);
    expect(v.machines[0]?.stats).toEqual({ runs: null, busySeconds: null, green: null });
  });
});

describe('the list of the cards', () => {
  it('names a machine once: a second one of the same id is left out', () => {
    const v = machinesFrom({ kind: 'hub.machines', status: 'ok', machines: [{ id: 'a', state: 'online' }, { id: 'a', state: 'asleep' }, { id: 'b' }] });
    expect(v.machines.map((m) => [m.id, m.state])).toEqual([
      ['a', 'online'],
      ['b', 'unknown'],
    ]);
  });

  it('knows a machine that is busy with something unnamed', () => {
    const cur = (c: object) => machinesFrom({ kind: 'hub.machines', status: 'ok', machines: [{ id: 'a', current: c }] }).machines[0]?.current ?? null;
    expect(isOccupied(cur({ what: 'busy' }))).toBe(true);
    expect(isOccupied(cur({ what: 'busy', repo: 'x.nvim' }))).toBe(false);
    expect(isOccupied(cur({ what: 'ci commit', repo: 'x.nvim' }))).toBe(false);
    expect(isOccupied(null)).toBe(false);
  });
});

describe('the figures of a machine', () => {
  it('says the share of green runs in whole percent, and none without a run', () => {
    const [a, b] = machinesFrom(doc).machines;
    expect(a && greenPercent(a)).toBe(92);
    expect(b && greenPercent(b)).toBeNull();
  });

  it('never says more than all runs were green', () => {
    const m = machinesFrom({ kind: 'hub.machines', status: 'ok', machines: [{ id: 'a', stats: { runs_7d: 4, green_7d: 9 } }] }).machines[0];
    expect(m && greenPercent(m)).toBe(100);
  });

  it('cuts the busy time into hours and minutes', () => {
    expect(busyTime(4200)).toEqual({ hours: 1, minutes: 10 });
    expect(busyTime(0)).toEqual({ hours: 0, minutes: 0 });
  });

  it('tones a verdict: nothing new broken is green, a regression red, the rest unknown', () => {
    expect([verdictTone('CLEAN'), verdictTone('KNOWN-RED'), verdictTone('REGRESSION'), verdictTone('UNCLASSIFIED')]).toEqual(['green', 'green', 'red', 'unknown']);
  });

  it('sums the pool', () => {
    expect(poolSummary(machinesFrom(doc).machines)).toEqual({ total: 2, online: 1, runs: 12 });
  });
});

describe('the machines with a history', () => {
  const doc = {
    kind: 'hub.machines',
    status: 'ok',
    days: 30,
    tz: '+01:00',
    machines: [
      { id: 'a', label: 'Tower', state: 'online', history: { totals: { runs: 2 } } },
      { id: 'b', state: 'online', current: { what: 'busy' } },
      { id: 'c', state: 'offline', current: { what: 'ci' } },
    ],
    former: [{ id: 'a' }, { id: 'old', label: 'Cellar', history: {} }],
    unknown: { totals: { runs: 1 } },
  };

  it('knows the period, the machines that are gone and the runs without one', () => {
    const view = machinesFrom(doc);
    expect(hasHistory(view)).toBe(true);
    expect(view.former.map((m) => m.id)).toEqual(['old']);
    expect(view.unknown?.totals.runs).toBe(1);
    expect([labelOf(view, 'a'), labelOf(view, 'old'), labelOf(view, 'x'), labelOf(null, 'a')]).toEqual(['Tower', 'Cellar', 'x', 'a']);
  });

  it('counts a machine that does not answer as away, whatever it did before', () => {
    expect(poolNow(machinesFrom(doc).machines)).toEqual({ free: 1, busy: 1, away: 1 });
  });

  it('has no history from an engine that keeps none, also when the hub was asked for one', () => {
    expect(hasHistory(machinesFrom({ kind: 'hub.machines', status: 'ok', days: 30, machines: [{ id: 'a' }], unknown: null }))).toBe(false);
    expect(hasHistory(machinesFrom({ kind: 'hub.machines', status: 'ok', machines: [{ id: 'a', history: {} }] }))).toBe(false);
  });
});
