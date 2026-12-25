// What ran on a machine of the pool over a period: the optional `history` of a machine in `testing-machines/1` and the
// pages of single runs (`testing-machine-runs/1`), as the hub hands them on. Read without trusting the shape, like
// `machines.ts`: a part that is missing or of another kind is `null`, zero or left out, never an error. The figures are
// the engine's; the page adds up only what stands side by side (all machines) and fills the days without a run.

/** The periods the page offers, in days with today; the hub takes no other. */
export const PERIODS = [1, 7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];
export const DEFAULT_PERIOD: Period = 30;

/** The words of `machine` that are no entry of the list: runs that name no machine. */
export const UNKNOWN_MACHINE = 'unknown';

export interface Figures {
  runs: number;
  /** Runs of chosen specs: counted beside the runs, never single. */
  partial: number;
  busySeconds: number;
  green: number;
  red: number;
  other: number;
}

export interface DayFigures extends Figures {
  /** `YYYY-MM-DD`. */
  day: string;
}

export interface RepoFigures extends Figures {
  repo: string;
  last: string | null;
}

/** Where the figures come from: the metrics of this computer (`here`) or those of the machine itself. */
export interface HistorySource {
  what: 'here' | 'machine';
  state: 'read' | 'kept' | 'never' | 'failed';
  at: string | null;
}

export interface History {
  /** The oldest day anything is known of; before it nothing is known, which is not: nothing ran. */
  since: string | null;
  totals: Figures;
  days: DayFigures[];
  repos: RepoFigures[];
  sources: HistorySource[];
  gaps: string[];
}

export interface MachineRun {
  /** The machine it ran on, when the page asked over all of them. */
  machine: string | null;
  /** The end of the run. */
  at: string | null;
  kind: string;
  repo: string | null;
  sha: string | null;
  verdict: string | null;
  durationS: number | null;
  /** The machine the run was started from, when it was another one. */
  startedFrom: string | null;
}

export interface RunsPage {
  status: 'ok' | 'unsupported' | 'timeout' | 'unavailable' | 'failed';
  runs: MachineRun[];
  next: string | null;
}

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const list = <T>(v: unknown, read: (raw: Record<string, unknown>) => T | null): T[] =>
  Array.isArray(v) ? v.map((raw) => (obj(raw) ? read(raw as Record<string, unknown>) : null)).filter((x): x is T => x !== null) : [];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | null => (typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

function figures(raw: Record<string, unknown> | null): Figures {
  const v = obj(raw?.['verdicts']);
  return {
    runs: num(raw?.['runs']),
    partial: num(raw?.['partial_runs']),
    busySeconds: num(raw?.['busy_s']),
    green: num(v?.['green']),
    red: num(v?.['red']),
    other: num(v?.['other']),
  };
}

/** The history of a machine; `null` from an engine that gives none. */
export function historyFrom(raw: unknown): History | null {
  const h = obj(raw);
  if (!h) return null;
  return {
    since: day(h['since']),
    totals: figures(obj(h['totals'])),
    days: list(h['days'], (d) => {
      const name = day(d['day']);
      return name === null ? null : { day: name, ...figures(d) };
    }),
    repos: list(h['repos'], (r) => {
      const repo = str(r['repo']);
      return repo === null ? null : { repo, last: str(r['last']), ...figures(r) };
    }),
    sources: list(h['sources'], (s) => {
      const what = s['what'] === 'here' || s['what'] === 'machine' ? s['what'] : null;
      const state = (['read', 'kept', 'never', 'failed'] as const).find((w) => w === s['state']);
      return what === null || state === undefined ? null : { what, state, at: str(s['at']) };
    }),
    gaps: Array.isArray(h['gaps']) ? h['gaps'].filter((g): g is string => typeof g === 'string') : [],
  };
}

const RUN_STATUSES = ['ok', 'unsupported', 'timeout', 'unavailable', 'failed'] as const;

/** A page of runs as the hub answers it; anything else is a failure to read. */
export function runsFrom(doc: unknown): RunsPage {
  const d = obj(doc);
  if (!d || d['kind'] !== 'hub.machine-runs') return { status: 'failed', runs: [], next: null };
  return {
    status: RUN_STATUSES.find((s) => s === d['status']) ?? 'failed',
    runs: list(d['runs'], (r) => {
      const seconds = r['duration_s'];
      return {
        machine: str(r['machine']),
        at: str(r['at']),
        kind: str(r['kind']) ?? '?',
        repo: str(r['repo']),
        sha: str(r['sha']),
        verdict: str(r['verdict']),
        durationS: typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds : null,
        startedFrom: str(r['started_from']),
      };
    }),
    next: str(d['next']),
  };
}

/** The figures of several machines together. */
export function addUp(all: readonly Figures[]): Figures {
  const sum: Figures = { runs: 0, partial: 0, busySeconds: 0, green: 0, red: 0, other: 0 };
  for (const f of all) for (const key of Object.keys(sum) as (keyof Figures)[]) sum[key] += f[key];
  return sum;
}

const MS_DAY = 86_400_000;
const NONE: Figures = { runs: 0, partial: 0, busySeconds: 0, green: 0, red: 0, other: 0 };

/** A day of the chart; `known` is false before the oldest day anything is known of. */
export interface ChartDay extends DayFigures {
  known: boolean;
}

/**
 * Every day of the period, oldest first, a day without a run with zeros. It ends today, or on the newest day the
 * engine names when its clock is a day ahead of the one of the page.
 */
export function everyDay(history: History, period: number, today: string): ChartDay[] {
  const byDay = new Map(history.days.map((d) => [d.day, d]));
  const newest = [...byDay.keys()].reduce((a, b) => (b > a ? b : a), today);
  const end = Date.parse(newest);
  return Array.from({ length: period }, (_, i) => {
    const name = new Date(end - (period - 1 - i) * MS_DAY).toISOString().slice(0, 10);
    return { ...(byDay.get(name) ?? { day: name, ...NONE }), known: history.since === null || name >= history.since };
  });
}

/**
 * The day it is, `YYYY-MM-DD`, on the clock of the computer that counted the days (`tz`, as `+01:00`): a phone in
 * another zone asks for the same days. Without a zone it is the clock of the page.
 */
export function dayOf(now: Date, tz: string | null): string {
  const zone = /^([+-])(\d{2}):(\d{2})$/.exec(tz ?? '');
  const minutes = zone ? (zone[1] === '-' ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3])) : -now.getTimezoneOffset();
  return new Date(now.getTime() + minutes * 60_000).toISOString().slice(0, 10);
}

const COMMIT = /^[0-9a-f]{7,40}$/;
const REMOTE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

/** The page of a commit on GitHub, when the repository is known there; foreign text never makes a link. */
export function commitLink(remote: string | null | undefined, sha: string | null): string | null {
  return remote && sha && REMOTE.test(remote) && COMMIT.test(sha) ? `https://github.com/${remote}/commit/${sha}` : null;
}

/** The repositories by the time they took, the longest first; the same time by name. */
export function byTime(repos: readonly RepoFigures[]): RepoFigures[] {
  return [...repos].sort((a, b) => b.busySeconds - a.busySeconds || (a.repo < b.repo ? -1 : 1));
}

/** The share of the runs with a verdict that broke nothing new, in whole percent; `null` without such a run. */
export function greenShare(f: Figures): number | null {
  const judged = f.green + f.red;
  return judged === 0 ? null : Math.round((f.green / judged) * 100);
}

/** What a verdict says, by the groups of the contract; a word it does not name says nothing. */
export function runTone(verdict: string | null): 'green' | 'red' | 'unknown' {
  const word = (verdict ?? '').toLowerCase();
  if (['green', 'clean', 'known-red', 'flaky', 'docs-only'].includes(word)) return 'green';
  return word === 'red' || word === 'regression' ? 'red' : 'unknown';
}
