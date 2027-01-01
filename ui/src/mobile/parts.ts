// Which parts a view of the phone has right now: a part with nothing in it has no tab, and what waits in one is the
// number beside its name (MUI-09).
import { guardFor, waitsFor } from '../lib/guard';
import type { Key } from '../lib/i18n';
import type { History as MachineHistory } from '../lib/machineHistory';
import { UNKNOWN_MACHINE } from '../lib/machineHistory';
import type { MachinesView } from '../lib/machines';
import { redCases, rowsOf, viewOf } from '../lib/model';
import type { Reader } from '../lib/reader.svelte';
import { mayNeedRelease, releaseCommand } from '../lib/release';

export interface Part {
  id: string;
  label: Key;
  /** How much waits there; 0 shows no number. */
  n: number;
}

/** The start page: the repositories, the machines, the cost of all runs. */
export function startParts(app: Pick<Reader, 'fleet' | 'hasMachines'>): Part[] {
  const parts: Part[] = [{ id: 'repos', label: 'mobile.part.repos', n: app.fleet ? rowsOf(app.fleet, { onlyRed: true }).length : 0 }];
  if (app.hasMachines) parts.push({ id: 'machines', label: 'menu.machines', n: 0 });
  if (app.fleet?.metrics) parts.push({ id: 'costs', label: 'mobile.part.costs', n: 0 });
  return parts;
}

/** Whether a machine of the pool ran something of this repository. */
function ranSomewhere(view: MachinesView | null, repo: string): boolean {
  if (!view) return false;
  const all = [...view.machines, ...view.former].map((m) => m.history).concat(view.unknown ?? null);
  return all.some((h) => h?.repos.some((r) => r.repo === repo) ?? false);
}

/** One repository. Empty while it is read. */
export function repoParts(app: Pick<Reader, 'repo' | 'findings' | 'findingsFailure' | 'machines' | 'guards' | 'released'>): Part[] {
  const doc = app.repo;
  if (!doc) return [];
  const parts: Part[] = [];
  const red = redCases(doc.cases).length + doc.cases_omitted;
  if (red > 0 || doc.notes.length > 0) parts.push({ id: 'cases', label: 'detail.red_cases', n: red });
  const findings = app.findings?.length ?? 0;
  if (findings > 0 || app.findingsFailure !== null) parts.push({ id: 'findings', label: 'findings.heading', n: findings });
  const ran = (doc.history?.runs.length ?? 0) > 0;
  const remote = doc.repo.ci_remote ?? null;
  if (ran) parts.push({ id: 'history', label: 'history.heading', n: 0 });
  if (ran || remote !== null || ranSomewhere(app.machines, doc.repo.name)) parts.push({ id: 'runs', label: 'mobile.part.runs', n: 0 });
  if (doc.metrics) parts.push({ id: 'costs', label: 'mobile.part.costs', n: 0 });
  const release = remote !== null && mayNeedRelease(remote.state) && releaseCommand(remote.repo, remote.sha) !== null;
  if (release || guardFor(app.guards, remote?.repo)) {
    parts.push({ id: 'guard', label: 'mobile.part.guard', n: waitsFor(app.guards, viewOf(doc.repo), app.released) ? 1 : 0 });
  }
  return parts;
}

/** What ran on the machine `id`, as far as the engine keeps it. */
export function historyOf(view: MachinesView | null, id: string): MachineHistory | null {
  if (!view) return null;
  if (id === UNKNOWN_MACHINE) return view.unknown;
  return [...view.machines, ...view.former].find((m) => m.id === id)?.history ?? null;
}

/** One machine: without a run in the period there is only its state, and no tab. */
export function machineParts(view: MachinesView | null, id: string): Part[] {
  const history = historyOf(view, id);
  if (!history || history.totals.runs === 0) return [];
  return [
    { id: 'machine-days', label: 'mobile.part.days', n: 0 },
    { id: 'machine-repos', label: 'mobile.part.repos', n: 0 },
    { id: 'machine-runs', label: 'mobile.part.runs', n: 0 },
  ];
}
