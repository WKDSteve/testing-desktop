// The machines of a pool as a hub answers them, made up, for the page of the phone. What the page of the PC shows of them
// is e2e/machines.spec.ts.
const verdicts = (green: number, red: number) => ({ green, red, other: 0 });
const days = Array.from({ length: 12 }, (_, i) => ({
  day: `2026-12-${23 - i}`,
  runs: 4 + (i % 5),
  partial_runs: 20,
  busy_s: 900 + 60 * i,
  verdicts: verdicts(3 + (i % 5), i % 3 === 0 ? 1 : 0),
}));
const history = {
  since: '2026-11-02',
  totals: { runs: 70, partial_runs: 240, busy_s: 14_760, verdicts: verdicts(66, 4) },
  days,
  repos: ['beta.nvim', 'alpha.nvim'].map((repo, i) => ({ repo, runs: 40 - 10 * i, busy_s: 9000 - 3000 * i, verdicts: verdicts(38 - 10 * i, 2), last: '2026-12-23T18:31:00Z' })),
  sources: [{ what: 'here', state: 'read', at: '2026-12-23T19:00:00Z' }],
  gaps: [],
};

export const BOARD = {
  schema: 1,
  kind: 'hub.machines',
  status: 'ok',
  stale: false,
  fetched: 1_798_052_400,
  days: 30,
  tz: '+00:00',
  machines: [
    { id: 'bench', label: 'Workshop PC', kind: 'local', state: 'online', slots: 2, load: { cpu_percent: 78, mem_free_mb: 4100 }, history },
    { id: 'pi', label: 'Small Pi', kind: 'ssh', state: 'asleep', wake: true, history: { totals: { runs: 0 }, days: [], repos: [], sources: [], gaps: [] } },
  ],
  former: [],
  unknown: null,
};

/** The single runs; `repo` and `day` narrow them as the hub does. */
export const RUNS = Array.from({ length: 6 }, (_, n) => ({
  machine: 'bench',
  at: `2026-12-${23 - n}T18:0${n}:00Z`,
  kind: ['ci-commit', 'suite'][n % 2],
  repo: ['beta.nvim', 'alpha.nvim'][n % 2],
  sha: `${n}f2a91c0d4e5`,
  verdict: ['clean', 'regression'][n % 2],
  duration_s: 41 + n * 57,
}));
