// The machines of the pool as the page holds them: what the hub's route `machines` says (`hub.machines`, its list
// from the engine's `testing machines --json`, contract `testing-machines/1`). The hub has cut the document to the
// fields of the contract; this reads it once more without trusting the shape, so a page never breaks on a field
// that is missing or of another kind. A part that is not there stays `null` and the view shows "–".

export type MachineState = 'online' | 'asleep' | 'offline' | 'unknown';

/** Why there is no list: the hub's words (`status` of the document). */
export type MachinesStatus = 'ok' | 'unsupported' | 'timeout' | 'unavailable' | 'failed';

export interface Verdict {
  repo: string | null;
  sha: string | null;
  verdict: string;
  at: string | null;
  durationS: number | null;
}

export interface Machine {
  id: string;
  label: string;
  kind: 'local' | 'wsl' | 'ssh' | null;
  state: MachineState;
  checked: string | null;
  capabilities: string[];
  slots: number | null;
  wake: boolean | null;
  load: { cpuPercent: number | null; memFreeMb: number | null } | null;
  current: { what: string | null; repo: string | null; sha: string | null; since: string | null } | null;
  last: Verdict[];
  stats: { runs: number | null; busySeconds: number | null; green: number | null } | null;
}

export interface MachinesView {
  status: MachinesStatus;
  /** The list on the page is the one read before; the newest read failed. */
  stale: boolean;
  /** When the list was read, in seconds since 1970; `null`: never. */
  fetched: number | null;
  machines: Machine[];
}

const STATES: readonly MachineState[] = ['online', 'asleep', 'offline', 'unknown'];
const STATUSES: readonly MachinesStatus[] = ['ok', 'unsupported', 'timeout', 'unavailable', 'failed'];

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

function verdict(raw: unknown): Verdict | null {
  const r = obj(raw);
  const word = r && str(r['verdict']);
  if (!r || !word) return null;
  return { repo: str(r['repo']), sha: str(r['sha']), verdict: word, at: str(r['at']), durationS: num(r['duration_s']) };
}

function machine(raw: unknown): Machine | null {
  const r = obj(raw);
  const id = r && str(r['id']);
  if (!r || !id) return null;
  const state = STATES.find((s) => s === r['state']) ?? 'unknown';
  const kind = r['kind'] === 'local' || r['kind'] === 'wsl' || r['kind'] === 'ssh' ? r['kind'] : null;
  const load = obj(r['load']);
  const current = obj(r['current']);
  const stats = obj(r['stats']);
  return {
    id,
    label: str(r['label']) ?? id,
    kind,
    state,
    checked: str(r['checked']),
    capabilities: Array.isArray(r['capabilities']) ? r['capabilities'].filter((c): c is string => typeof c === 'string') : [],
    slots: num(r['slots']),
    wake: typeof r['wake'] === 'boolean' ? r['wake'] : null,
    load: load ? { cpuPercent: num(load['cpu_percent']), memFreeMb: num(load['mem_free_mb']) } : null,
    current: current ? { what: str(current['what']), repo: str(current['repo']), sha: str(current['sha']), since: str(current['since']) } : null,
    last: Array.isArray(r['last']) ? r['last'].map(verdict).filter((v): v is Verdict => v !== null) : [],
    stats: stats ? { runs: num(stats['runs_7d']), busySeconds: num(stats['busy_s_7d']), green: num(stats['green_7d']) } : null,
  };
}

/** What the page holds of the answer of the hub; anything that is not of the hub's form is a failure to read. */
export function machinesFrom(doc: unknown): MachinesView {
  const d = obj(doc);
  if (!d || d['kind'] !== 'hub.machines') return { status: 'failed', stale: false, fetched: null, machines: [] };
  const status = STATUSES.find((s) => s === d['status']) ?? 'failed';
  const all = Array.isArray(d['machines']) ? d['machines'].map(machine).filter((m): m is Machine => m !== null) : [];
  // an id names a machine once (it is the key of the cards): the first of an id stays
  const list = all.filter((m, i) => all.findIndex((o) => o.id === m.id) === i);
  return { status, stale: d['stale'] === true, fetched: num(d['fetched']), machines: list };
}

/** The share of the runs of the seven days that ended green, in whole percent; `null` without a run or a count. */
export function greenPercent(m: Machine): number | null {
  const s = m.stats;
  if (!s || s.runs === null || s.green === null || s.runs === 0) return null;
  return Math.round((Math.min(s.green, s.runs) / s.runs) * 100);
}

/** The time a machine spent on runs in the seven days, as `{ hours, minutes }` rounded to whole minutes. */
export function busyTime(seconds: number): { hours: number; minutes: number } {
  const total = Math.round(seconds / 60);
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** A verdict of a run as a tone of the page: green for nothing new broken, red for a regression, else unknown. */
export function verdictTone(word: string): 'green' | 'red' | 'unknown' {
  if (['CLEAN', 'KNOWN-RED', 'FLAKY'].includes(word)) return 'green';
  if (word === 'REGRESSION') return 'red';
  return 'unknown';
}

/** The sums over the machines for the top line: how many are there, how many can take a run now, runs of 7 days. */
export function poolSummary(list: readonly Machine[]): { total: number; online: number; runs: number } {
  return {
    total: list.length,
    online: list.filter((m) => m.state === 'online').length,
    runs: list.reduce((n, m) => n + (m.stats?.runs ?? 0), 0),
  };
}

/**
 * The engine says `busy` as what runs when the machine is taken but not by what (another run of the pool, a person at
 * it): a word of the contract, shown in the words of the page and not raw.
 */
export function isOccupied(current: Machine['current']): boolean {
  return current !== null && current.what === 'busy' && current.repo === null && current.sha === null;
}
