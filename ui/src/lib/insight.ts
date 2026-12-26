// What the pages of a repository and of the fleet make of the engine's numbers: a week against the week before it, the
// verdicts in groups a person can tell apart, the cases that are red most often and the messages that repeat. Only
// sorting and adding up: nothing is judged here that the engine did not judge.
import { markHidden } from 'appkit-ui/text';
import type { Case, History, Metrics } from './contract';
import { redCases } from './model';

const DAY_MS = 86_400_000;

/** A text to take along: lines of foreign text, each with its hidden characters made visible, so nothing that the page
 *  would not show goes into a clipboard. */
function toCopy(lines: readonly string[]): string {
  return lines.flatMap((text) => text.split(/\r?\n/)).map((line) => markHidden(line)).join('\n');
}

export interface WeekMinutes {
  /** Machine minutes of the seven days that end at the day of the last run. */
  minutes: number;
  /** The same of the seven days before; `null`: the log does not reach that far back, so there is nothing to compare. */
  previous: number | null;
}

/** The calendar day (UTC) `back` days before the day of `iso`, as `YYYY-MM-DD`; `null`: `iso` is no time. */
function dayBefore(iso: string, back: number): string | null {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : new Date(at - back * DAY_MS).toISOString().slice(0, 10);
}

/** The last seven days with the seven before them. The week ends at the last run, not at the clock: an old export keeps
 *  its last week. */
export function weekMinutes(m: Metrics): WeekMinutes | null {
  const end = dayBefore(m.last, 0);
  const start = dayBefore(m.last, 6);
  const before = dayBefore(m.last, 13);
  const first = dayBefore(m.first, 0);
  if (end === null || start === null || before === null || first === null) return null;
  const sum = (from: string, to: string): number =>
    Math.round(m.days.filter((d) => d.day >= from && d.day <= to).reduce((n, d) => n + d.minutes, 0) * 10) / 10;
  const previousEnd = dayBefore(m.last, 7) as string;
  return { minutes: sum(start, end), previous: first <= before ? sum(before, previousEnd) : null };
}

/** The groups of verdicts, in the order the bar and its legend show them. */
export const VERDICT_GROUPS = ['green', 'flaky', 'known', 'new', 'red', 'none'] as const;
export type VerdictGroup = (typeof VERDICT_GROUPS)[number];

/** The group of one verdict of the engine; what is not known counts as "no verdict", never as green. */
export function verdictGroup(verdict: string): VerdictGroup {
  switch (verdict) {
    case 'clean':
    case 'green':
    case 'green-partial':
    case 'landed':
      return 'green';
    case 'flaky':
      return 'flaky';
    case 'known-red':
      return 'known';
    case 'regression':
      return 'new';
    case 'red':
      return 'red';
    default:
      return 'none';
  }
}

export interface VerdictCount {
  group: VerdictGroup;
  n: number;
}

/** The verdicts of the kinds, grouped; groups without a run are left out. */
export function verdictCounts(kinds: Metrics['kinds']): VerdictCount[] {
  const counts = new Map<VerdictGroup, number>();
  for (const kind of kinds) {
    for (const v of kind.verdicts) {
      const group = verdictGroup(v.verdict);
      counts.set(group, (counts.get(group) ?? 0) + v.n);
    }
  }
  return VERDICT_GROUPS.filter((group) => (counts.get(group) ?? 0) > 0).map((group) => ({ group, n: counts.get(group) as number }));
}

/** The kinds that say something about the whole suite: a run of single files is often red on purpose. */
export function wholeKinds(kinds: Metrics['kinds']): Metrics['kinds'] {
  return kinds.filter((kind) => kind.kind !== 'suite-partial');
}

export interface RedRow {
  id: string;
  n: number;
  flaky: boolean;
  /** The newest listed run that had it red; `null`: none of the listed runs names it. */
  lastSeen: string | null;
  /** What to take along: the id, the message of the last result when it is one of its red cases, the commit. */
  copy: string;
}

/** The engine's list of the cases that are red most often, each with what the other parts of the document say about it. */
export function redRows(history: History, cases: readonly Case[]): RedRow[] {
  const flaky = new Set(history.stats.flaky);
  return history.stats.red_top.map((item) => {
    let seen: History['runs'][number] | null = null;
    for (const run of history.runs) {
      if (run.red.includes(item.id) && (seen === null || run.ts > seen.ts)) seen = run;
    }
    // a skipped case carries its reason as message: that is no error to take along
    const message = redCases(cases).find((c) => c.id === item.id)?.message ?? null;
    const lines = [item.id];
    if (message !== null) lines.push(message);
    if (seen?.sha) lines.push(`commit ${seen.sha}`);
    return { id: item.id, n: item.n, flaky: flaky.has(item.id), lastSeen: seen?.ts ?? null, copy: toCopy(lines) };
  });
}

/** What two messages of the same kind have in common: the first line, without paths and numbers. */
export function messageKey(message: string): string {
  const first = message.split('\n', 1)[0] ?? '';
  return first
    .replace(/\S*[\\/]\S*/g, '…')
    .replace(/\b0x[0-9a-f]+\b/gi, 'N')
    .replace(/\d+/g, 'N')
    .trim();
}

export interface MessageGroup {
  /** The first line of the first of them, as the engine wrote it. */
  title: string;
  n: number;
  /** Where each was red: file and line. */
  places: string[];
  /** The first message whole, then the places. */
  copy: string;
}

/** The messages that more than one red case of the last result shares, the most frequent first. A message of one case
 *  is already read at that case. */
export function messageGroups(cases: readonly Case[]): MessageGroup[] {
  const groups = new Map<string, Case[]>();
  for (const c of cases) {
    if (c.message === null) continue;
    const key = messageKey(c.message);
    // only paths, numbers and punctuation left: two such messages have nothing in common that could be seen
    if (/^[\s\p{P}\p{S}N]*$/u.test(key)) continue;
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }
  return [...groups.values()]
    .filter((list) => list.length > 1)
    .sort((a, b) => b.length - a.length)
    .map((list) => {
      const message = (list[0] as Case).message as string;
      const places = list.map((c) => (c.line === null ? c.file : `${c.file}:${c.line}`));
      return { title: message.split('\n', 1)[0] ?? '', n: list.length, places, copy: toCopy([message, ...places]) };
    });
}

/** What one red case hands over: its id, its message and where it is. */
export function caseCopy(c: Case): string {
  const lines = [c.id];
  if (c.message !== null) lines.push(c.message);
  lines.push(c.line === null ? c.file : `${c.file}:${c.line}`);
  return toCopy(lines);
}
