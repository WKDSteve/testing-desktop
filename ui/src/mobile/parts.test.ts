import { describe, expect, it } from 'vitest';
import { UNKNOWN_MACHINE } from '../lib/machineHistory';
import { historyOf, machineParts, repoParts, startParts } from './parts';

type Repo = Parameters<typeof repoParts>[0];
type Start = Parameters<typeof startParts>[0];
type Machines = NonNullable<Repo['machines']>;

const ids = (parts: { id: string }[]) => parts.map((p) => p.id);

const row = (ci_remote: unknown = null) => ({ key: 'k', name: 'beta.nvim', ci_remote, local: null, hosted: null, systems: {} });
function repo(doc: Record<string, unknown>, more: Record<string, unknown> = {}): Repo {
  return {
    repo: { repo: row(), cases: [], cases_omitted: 0, notes: [], metrics: null, history: { runs: [] }, ...doc },
    findings: [],
    findingsFailure: null,
    machines: null,
    guards: null,
    released: null,
    ...more,
  } as unknown as Repo;
}

const history = (runs: number, repos: string[] = []) => ({ totals: { runs }, days: [], repos: repos.map((r) => ({ repo: r })) });
const machines = {
  machines: [{ id: 'bench', history: history(3, ['beta.nvim']) }, { id: 'pi', history: history(0) }, { id: 'bare' }],
  former: [{ id: 'cellar', history: history(1) }],
  unknown: history(2, ['gamma.nvim']),
} as unknown as Machines;

describe('the parts of a repository', () => {
  it('has none while it is read, and none for what is empty', () => {
    expect(repoParts({ ...repo({}), repo: null })).toEqual([]);
    expect(repoParts(repo({}))).toEqual([]);
  });

  it('counts the red cases with those the hub left out, and shows a note without a case', () => {
    const red = { status: 'fail', name: 'x' };
    expect(repoParts(repo({ cases: [red, { status: 'pass', name: 'y' }], cases_omitted: 2 }))).toMatchObject([{ id: 'cases', n: 3 }]);
    expect(repoParts(repo({ notes: ['the report is gone'] }))).toMatchObject([{ id: 'cases', n: 0 }]);
  });

  it('shows the findings also when reading them failed: their words stand there', () => {
    expect(repoParts(repo({}, { findings: [{}, {}] }))).toMatchObject([{ id: 'findings', n: 2 }]);
    expect(repoParts(repo({}, { findingsFailure: 'unreachable' }))).toMatchObject([{ id: 'findings', n: 0 }]);
  });

  it('shows the runs also for a CI without a local run, and for runs on a machine of the pool', () => {
    expect(ids(repoParts(repo({ history: { runs: [{}] } })))).toEqual(['history', 'runs']);
    expect(ids(repoParts(repo({ repo: row({ state: 'success', sha: null }) })))).toContain('runs');
    expect(ids(repoParts(repo({}, { machines })))).toEqual(['runs']);
    expect(ids(repoParts(repo({ repo: { ...row(), name: 'gamma.nvim' } }, { machines })))).toEqual(['runs']);
    expect(ids(repoParts(repo({ repo: { ...row(), name: 'alpha.nvim' } }, { machines })))).toEqual([]);
  });
});

describe('the parts of a machine', () => {
  it('has tabs only with a run, also for a former and the unnamed one', () => {
    expect(ids(machineParts(machines, 'bench'))).toEqual(['machine-days', 'machine-repos', 'machine-runs']);
    for (const id of ['cellar', UNKNOWN_MACHINE]) expect(machineParts(machines, id)).toHaveLength(3);
    for (const id of ['pi', 'bare', 'nobody']) expect(machineParts(machines, id)).toEqual([]);
    expect(machineParts(null, 'bench')).toEqual([]);
    expect(historyOf(machines, 'bare')).toBeNull();
  });
});

describe('the parts of the start page', () => {
  it('has the machines only where the hub knows them, and the cost only with figures', () => {
    expect(startParts({ fleet: null, hasMachines: false } as Start)).toMatchObject([{ id: 'repos', n: 0 }]);
    expect(ids(startParts({ fleet: { repos: [], metrics: {} }, hasMachines: true } as unknown as Start))).toEqual(['repos', 'machines', 'costs']);
  });
});
