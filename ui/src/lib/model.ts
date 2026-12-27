// What the views show of the documents of testing.nvim: pure functions of the documents, no state, no transport.
// Text of the engine (names, messages, outputs) is foreign: it is only ever shown as text, with the characters that
// hide or reorder what is read made visible (`shown`), and a link is built only to a CI run of GitHub (`runLink`).

import { markHidden } from 'appkit-ui/text';
import type { Case, Cell, Fleet, HistoryRun, Metrics, RemoteState, Row } from './contract';
import { whyFrom, type Why } from './guard';
import type { Key } from './i18n';

/** The three systems of the CI, in the order of the columns. */
export const SYSTEMS = ['ubuntu', 'windows', 'macos'] as const;
export type System = (typeof SYSTEMS)[number];

/** How a result reads at a glance. `unknown` is not green: nothing was read, or nothing could be. */
export type Tone = 'green' | 'red' | 'running' | 'waiting' | 'skipped' | 'unknown';

/** A row of the overview. */
export interface View {
  key: string;
  name: string;
  local: { tone: Tone; verdict: string | null; failed: number; ts: string | null } | null;
  ci: Record<System, { tone: Tone; state: RemoteState | null; link: string | null }>;
  run: { tone: Tone; state: RemoteState | null; link: string | null } | null;
  red: boolean;
  /** `owner/name` on GitHub, when the CI adapter knows it. */
  github: string | null;
  /**
   * The full id of the commit whose run the runner guard refused (`ci_remote.guard` of the engine): no test ran, it
   * waits for its release. `null` in every other case, and when the repository or the id is not plain.
   */
  refused: string | null;
  /** Why it was refused (`ci_remote.guard_why`), beside `refused` only; `null` from an engine that does not say. */
  why: Why | null;
}

const RED_STATES: readonly RemoteState[] = ['failure', 'rejected', 'cancelled', 'no_runner'];

/** The tone of a state of the CI adapter. */
export function remoteTone(state: RemoteState | null | undefined): Tone {
  switch (state) {
    case 'success':
      return 'green';
    case 'failure':
    case 'rejected':
    case 'cancelled':
    case 'no_runner':
      return 'red';
    case 'running':
    case 'queued':
      return 'running';
    case 'waiting_runner':
      return 'waiting';
    case 'skipped':
    case 'no_run':
    case 'no_github':
      return 'skipped';
    default:
      return 'unknown';
  }
}

/** The tone of a local verdict; `green-partial` is not a full green and reads as unknown. */
export function verdictTone(verdict: string | null | undefined): Tone {
  if (verdict === 'green') return 'green';
  if (verdict === 'red' || verdict === 'error' || verdict === 'infra') return 'red';
  return 'unknown';
}

// A run or a job of a repository on GitHub, and nothing else: the host and the form of the path are fixed, owner and
// repository are plain names, the rest is numbers.
const RUN_LINK = /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}\/actions\/runs\/[0-9]{1,20}(?:\/job\/[0-9]{1,20})?$/;

/** The address of a CI run, when it is one; anything else is shown as text, never as a link. */
export function runLink(url: string | null | undefined): string | null {
  return typeof url === 'string' && RUN_LINK.test(url) ? url : null;
}

function cell(c: Cell | undefined): View['ci'][System] {
  if (!c) return { tone: 'unknown', state: null, link: null };
  return { tone: remoteTone(c.state), state: c.state, link: runLink(c.url) };
}

/** The failed cases of a local summary: failures, errors, time-outs and crashes. */
function failedOf(row: Row): number {
  const s = row.local?.summary;
  return s ? s.fail + s.error + s.timeout + s.crash : 0;
}

/** One row of the fleet as the overview shows it. */
export function viewOf(row: Row): View {
  const remote = row.ci_remote;
  const local = row.local
    ? { tone: verdictTone(row.local.verdict), verdict: row.local.verdict, failed: failedOf(row), ts: row.local.ts }
    : null;
  const ci = {
    ubuntu: cell(remote?.os.ubuntu ?? undefined),
    windows: cell(remote?.os.windows ?? undefined),
    macos: cell(remote?.os.macos ?? undefined),
  };
  const run = remote ? { tone: remoteTone(remote.state), state: remote.state, link: runLink(remote.run?.url) } : null;
  const red =
    local?.tone === 'red' ||
    verdictTone(row.ci_local?.verdict) === 'red' ||
    (remote !== null && RED_STATES.includes(remote.state)) ||
    SYSTEMS.some((s) => ci[s].tone === 'red');
  // a document of an engine that does not write `guard` yet is what it was
  const refused = remote?.guard === 'refused' && remote.repo && /^[0-9a-f]{40}$/.test(remote.sha ?? '') ? remote.sha : null;
  // an engine before the field has none, and only a word of the fixed set is taken
  const why = refused === null ? null : whyFrom(remote?.guard_why);
  return { key: row.key, name: row.name, local, ci, run, red, github: remote?.repo ?? null, refused, why };
}

/** The sentence that explains one cell of the overview: a key of the words and what fills it. */
export interface Tip {
  key: Key;
  params: Record<string, string | number>;
}

/** What the cell of the local run of a repository means. */
export function localTip(view: View): Tip {
  const repo = markHidden(view.name);
  const local = view.local;
  if (!local) return { key: 'tip.local.none', params: { repo } };
  if (local.failed > 0) return { key: 'tip.local.failed', params: { repo, n: local.failed } };
  if (local.tone === 'green') return { key: 'tip.local.green', params: { repo } };
  if (local.tone === 'red') return { key: 'tip.local.red', params: { repo } };
  if (local.verdict === 'green-partial') return { key: 'tip.local.partial', params: { repo } };
  return { key: 'tip.local.unknown', params: { repo } };
}

/** The states a sentence exists for; a state the page does not know reads as unknown. */
const TIP_STATES: readonly RemoteState[] = [
  'failure',
  'rejected',
  'cancelled',
  'no_runner',
  'unknown',
  'waiting_runner',
  'queued',
  'running',
  'success',
  'skipped',
  'no_run',
  'no_github',
];

/** The states of a whole repository that explain a system without a job of its own. */
const WHOLE_STATES: readonly RemoteState[] = ['rejected', 'skipped', 'no_run', 'no_github', 'unknown'];

/** What the cell of the CI of a repository on one system means. */
export function ciTip(view: View, system: System): Tip {
  const params = { repo: markHidden(view.name), system };
  if (view.run === null) return { key: 'tip.ci.not_asked', params };
  const state = view.ci[system].state;
  if (state === null) {
    const whole = view.run.state;
    if (whole !== null && WHOLE_STATES.includes(whole)) return { key: `tip.ci.${whole}`, params };
    return { key: 'tip.ci.no_job', params };
  }
  return { key: TIP_STATES.includes(state) ? `tip.ci.${state}` : 'tip.ci.unknown', params };
}

/**
 * The rows of the fleet: red first, then by name; with `onlyRed` the red ones only; `query` a part of the name; `only`
 * a choice of the caller (the rows that wait for a release).
 */
export function rowsOf(fleet: Fleet, options: { onlyRed?: boolean; query?: string; only?: ((view: View) => boolean) | null } = {}): View[] {
  const query = (options.query ?? '').trim().toLowerCase();
  return fleet.repos
    .map(viewOf)
    .filter((v) => !options.onlyRed || v.red)
    .filter((v) => !options.only || options.only(v))
    .filter((v) => query === '' || v.name.toLowerCase().includes(query))
    .sort((a, b) => Number(b.red) - Number(a.red) || a.name.localeCompare(b.name));
}

/** What the fleet says about itself that the page must not hide: why less was released, what was left out. */
export interface FleetNotes {
  /** The data classes could not be used (`classes.problem`): an empty fleet is not a green one. */
  classesProblem: string | null;
  excluded: number;
  /** The adapter of the CI was asked and failed. */
  remoteError: string | null;
  /** The local results were not read (the workstation). */
  localRead: boolean;
}

/** The words for the repositories the data classes keep back: one is said in the singular. */
export function excludedKey(n: number): Key {
  return n === 1 ? 'fleet.excluded_one' : 'fleet.excluded';
}

export function notesOf(fleet: Fleet): FleetNotes {
  return {
    classesProblem: fleet.classes?.problem ?? null,
    excluded: fleet.excluded,
    remoteError: fleet.remote.error,
    localRead: fleet.local_read !== false,
  };
}

/** The tone of a run of the log. A verdict the page does not know is unknown, never green. */
export function runTone(verdict: string): Tone {
  if (verdict === 'green-partial') return 'green';
  return verdictTone(verdict);
}

/** The share of green among the runs with a result, in whole percent; `null`: there is none to say anything about. */
export function greenPercent(green: number, red: number): number | null {
  return green + red > 0 ? Math.round((green / (green + red)) * 100) : null;
}

/** What the page says at a glance about the cost of a repository's heavy runs (`metrics` of its document). */
export interface MetricsSummary {
  runs: number;
  minutes: number;
  /** Minutes waited in the queue, all kinds. */
  waitMinutes: number;
  /** Runs that waited. */
  waited: number;
  /** Percent of the commit checks that were quick (`ci-commit-quick` of all `ci-commit*`); `null`: none. */
  quickShare: number | null;
  /** Runs of this machine per push of main; `null`: no push known. */
  perPush: number | null;
  pushes: number | null;
  /** Percent of the selected spec files that came from the cache; `null`: no suite run. */
  hitRate: number | null;
}

/** Sum up `metrics` for the tiles; the numbers stay the engine's, only added up. */
export function metricsSummary(m: Metrics): MetricsSummary {
  let wait = 0;
  let waited = 0;
  let quick = 0;
  let full = 0;
  for (const k of m.kinds) {
    wait += k.wait_minutes;
    waited += k.waited;
    if (k.kind === 'ci-commit-quick') quick += k.runs;
    if (k.kind === 'ci-commit') full += k.runs;
  }
  return {
    runs: m.runs,
    minutes: m.minutes,
    waitMinutes: Math.round(wait * 10) / 10,
    waited,
    quickShare: quick + full > 0 ? Math.round((quick / (quick + full)) * 100) : null,
    perPush: m.runs_per_push,
    pushes: m.pushes,
    hitRate: m.cache.hit_rate,
  };
}

/** The periods the list of runs can be cut to, in days; `null`: all runs of the log. */
export const RUN_PERIODS = [null, 7, 30, 90] as const;
export type RunPeriod = (typeof RUN_PERIODS)[number];

/**
 * The runs of the log the list shows: only red ones, the ones whose text holds the query (time, kind, verdict, commit,
 * profile, the ids of the red cases; case-blind), within `days` before the newest run of the log. The period ends at the
 * newest run, not at the clock, like the engine's statistics: an old export shows its last days, not an empty list.
 */
export function filterRuns(
  runs: readonly HistoryRun[],
  options: { onlyRed?: boolean; query?: string; days?: RunPeriod } = {},
): HistoryRun[] {
  const query = (options.query ?? '').trim().toLowerCase();
  let newest = -Infinity;
  for (const run of runs) {
    const at = Date.parse(run.ts);
    if (!Number.isNaN(at) && at > newest) newest = at;
  }
  const from = options.days && Number.isFinite(newest) ? newest - options.days * 86_400_000 : -Infinity;
  return runs.filter((run) => {
    if (options.onlyRed && runTone(run.verdict) !== 'red') return false;
    if (from > -Infinity) {
      const at = Date.parse(run.ts);
      // a run whose time is no time cannot be placed in a period: only the whole log shows it
      if (Number.isNaN(at) || at < from) return false;
    }
    if (query === '') return true;
    const text = [run.ts, run.kind, run.scope, run.verdict, run.sha ?? '', run.profile ?? '', ...run.red]
      .join(' ')
      .toLowerCase();
    return text.includes(query);
  });
}

/**
 * A cell of a CSV file: quoted when it holds a separator, a quote or a line break; a text that a spreadsheet would read
 * as a formula (`=`, `+`, `-`, `@`, a tab or a carriage return first) gets a `'` in front, so opening the file runs
 * nothing (the ids of red cases come from the tested code).
 */
export function csvCell(value: string | number | boolean | null): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * A table as CSV: the header line, then one line per row, each cell through `csvCell`; lines end in CRLF. The one form
 * of every CSV of the page (the history, the export of the view).
 */
export function csvText(head: readonly string[], rows: readonly (readonly (string | number | boolean | null)[])[]): string {
  const lines = [head.join(','), ...rows.map((r) => r.map(csvCell).join(','))];
  return `${lines.join('\r\n')}\r\n`;
}

/** A value as JSON, indented by two, with a newline at the end: the one form of every JSON of the page. */
export function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** The runs that name their slowest cases or why cases were skipped, newest first as the log has them. */
export function runsWithCases(runs: readonly HistoryRun[]): HistoryRun[] {
  return runs.filter((run) => (run.slowest?.length ?? 0) > 0 || skipRows(run.skips).length > 0);
}

/** The run whose cases the page shows first: the newest whole run that names them, else the newest that does. */
export function firstWithCases(runs: readonly HistoryRun[]): HistoryRun | null {
  const named = runsWithCases(runs);
  return named.find((run) => run.scope === 'full') ?? named[0] ?? null;
}

/** Why cases were skipped, the most frequent reason first; `other` (the reasons the engine did not name) is last. */
export function skipRows(skips: HistoryRun['skips']): { reason: string; n: number; rest: boolean }[] {
  return Object.entries(skips ?? {})
    .map(([reason, n]) => ({ reason, n, rest: reason === 'other' }))
    .sort((a, b) => Number(a.rest) - Number(b.rest) || b.n - a.n || (a.reason < b.reason ? -1 : 1));
}

/** The runs as CSV, one line per run (the red cases joined by a space), with a header line; lines end in CRLF. */
export function runsCsv(runs: readonly HistoryRun[]): string {
  const head = ['ts', 'kind', 'scope', 'verdict', 'ms', 'sha', 'dirty', 'profile', 'red', 'red_more'];
  return csvText(
    head,
    runs.map((r) => [r.ts, r.kind, r.scope, r.verdict, r.ms, r.sha, r.dirty, r.profile, r.red.join(' '), r.red_more]),
  );
}

/** The runs as JSON: the entries of the log as the engine wrote them, under the repository they belong to. */
export function runsJson(repo: string, runs: readonly HistoryRun[]): string {
  return jsonText({ repo, runs });
}

/** How long ago a time of a document was, for a page that shows an old state; `null`: it is no time, or in the future. */
export function ageOf(iso: string, now: number): { unit: 'now' | 'minutes' | 'hours' | 'days'; n: number } | null {
  const then = Date.parse(iso);
  if (Number.isNaN(then) || then > now + 60_000) return null;
  const minutes = Math.max(0, Math.floor((now - then) / 60_000));
  if (minutes < 1) return { unit: 'now', n: 0 };
  if (minutes < 60) return { unit: 'minutes', n: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return { unit: 'hours', n: hours };
  return { unit: 'days', n: Math.floor(hours / 24) };
}

/** Foreign text as it may be shown: the hidden characters made visible; `null` stays `null`. */
export function shown(text: string | null | undefined): string | null {
  return typeof text === 'string' ? markHidden(text) : null;
}

/** The title of a case: its `describe` path and its name. */
export function caseTitle(c: Case): string {
  return markHidden([...c.describe, c.name ?? c.id].join(' › '));
}

/** One finding of the last run, as the page shows it: every field is text of the engine or `null`, nothing else. */
export interface Finding {
  fp: string;
  kind: string;
  title: string;
  excerpt: string;
  where: { file: string; line: number | null } | null;
  repro: string | null;
  rule: string | null;
  /** The CI run it came from, when there is one; `link` only for a run of GitHub (`runLink`). */
  run: { source: string; os: string | null; link: string | null } | null;
  /** The document of the engine (`testing-finding/1`) as it came, for a hand-over to another app (`lib/intent.ts`); never shown. */
  raw: Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * The findings of a `findings` document. The engine's documents are foreign: a finding that is not an object or has
 * no `fp` is left out, a field of another type is `null`, and nothing of a finding is ever read as markup or as a link
 * (except a CI run, by `runLink`).
 */
export function findingsOf(doc: { findings?: unknown }): Finding[] {
  if (!Array.isArray(doc.findings)) return [];
  const out: Finding[] = [];
  for (const raw of doc.findings as unknown[]) {
    const f = record(raw);
    const fp = f ? text(f['fp']) : null;
    if (!f || !fp) continue;
    const where = record(f['where']);
    const file = where ? text(where['file']) : null;
    const line = where && typeof where['line'] === 'number' && Number.isFinite(where['line']) ? where['line'] : null;
    const run = record(f['run']);
    const source = run ? text(run['source']) : null;
    out.push({
      fp,
      kind: text(f['kind']) ?? 'unknown',
      title: text(f['title']) ?? '',
      excerpt: text(f['excerpt']) ?? '',
      where: file !== null ? { file, line } : null,
      repro: text(f['repro']),
      rule: text(f['rule']),
      run: source !== null && run ? { source, os: text(run['os']), link: runLink(text(run['url'])) } : null,
      raw: f,
    });
  }
  return out;
}

/** The red cases of a repository: those that failed in any way, in the order of the document. */
export function redCases(cases: readonly Case[]): Case[] {
  return cases.filter((c) => c.status !== 'pass' && c.status !== 'skip' && c.status !== 'xfail');
}
