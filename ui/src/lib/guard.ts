// The runner guard of testing.nvim as the page shows it: per repository on GitHub the mode it goes by, and why solo mode
// ended by itself. The hub reads it from the engine (`/api/testing/guard`); the page only shows it, a mode is changed in
// a terminal. Nothing here touches a transport or the DOM.

import type { Key } from './i18n';

const MODES = ['solo', 'auto', 'always', 'off'] as const;
export type GuardMode = (typeof MODES)[number];

const FOUND = ['collaborator', 'contributor', 'pull_request'] as const;

export interface SoloEnd {
  /** What was found; empty: not told. The engine names no account here. */
  by: (typeof FOUND)[number][];
  /** `YYYY-MM-DD`; `null`: not told. */
  day: string | null;
}

export interface Guard {
  /** `null`: the engine does not say, or a mode this page does not know. */
  mode: GuardMode | null;
  /** Solo mode ended by itself; `null`: it did not. */
  flipped: SoloEnd | null;
}

export interface Guards {
  /** The engine did not read its list whole. */
  torn: boolean;
  /** By `owner/name` in lower case (GitHub does not tell the case of a name apart). */
  repos: Record<string, Guard>;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

function soloEnd(v: unknown): SoloEnd | null {
  if (typeof v !== 'object' || v === null) return null;
  const { by, day } = v as Record<string, unknown>;
  return {
    by: FOUND.filter((f) => Array.isArray(by) && by.includes(f)),
    day: typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) ? day : null,
  };
}

export function guardOf(row: Record<string, unknown>): Guard {
  return { mode: MODES.find((m) => m === row['guard']) ?? null, flipped: soloEnd(row['flipped']) };
}

/** The answer of the hub; `null` when the step did not go through: then nothing is shown. */
export function guardsFrom(doc: unknown): Guards | null {
  const d = (typeof doc === 'object' && doc !== null ? doc : {}) as Record<string, unknown>;
  if (d['exit'] !== 0 || !Array.isArray(d['repos'])) return null;
  const repos: Record<string, Guard> = Object.create(null) as Record<string, Guard>;
  for (const row of d['repos'] as unknown[]) {
    const r = (typeof row === 'object' && row !== null ? row : {}) as Record<string, unknown>;
    const name = str(r['name']);
    if (name !== null) repos[name.toLowerCase()] = guardOf(r);
  }
  return { torn: d['list'] === 'partial' || d['list'] === 'unread', repos };
}

/** The guard of a repository GitHub knows as `repo`; `null` when there is none to show. */
export function guardFor(guards: Guards | null, repo: string | null | undefined): Guard | null {
  return (repo && guards?.repos[repo.toLowerCase()]) || null;
}

/**
 * The commit of a repository that waits for its release: the runner guard refused its run (`refused` of the row).
 * Never in solo mode: there the guard lets the owner's commits run, so there is nothing to release. One per
 * repository, the head of origin: that is the run the engine reports. Not a commit this page released just now with
 * its runs started again (`restartedFor`): it waits for nothing any more, though the engine still reports the old run.
 */
export function waitsFor(guards: Guards | null, row: Refusable, released: Released = {}): string | null {
  if (guardFor(guards, row.github)?.mode === 'solo' || restartedFor(row, released) !== null) return null;
  // refused for a reason no release changes: it does not wait for one (`refusedFor`)
  if (row.why != null && !RELEASE_HELPS.includes(row.why)) return null;
  return row.refused;
}

/** What `waitsFor` reads of a row of the fleet. */
export interface Refusable {
  github: string | null;
  refused: string | null;
  /** Why the guard refused it (`whyFrom`); absent or `null` from an engine that does not say. */
  why?: Why | null;
}

/**
 * Why the runner guard refused a run, as the engine hands it on (`ci_remote.guard_why`): the one word the guard wrote
 * into the job's log. `unknown`: the engine could not read the log, or the log names no word.
 */
export const WHYS = ['unreviewed', 'no_answer', 'pull_request', 'event', 'actor', 'no_facts', 'other', 'unknown'] as const;
export type Why = (typeof WHYS)[number];

/** The reasons a release answers; with `unknown` and `other` the page does not know better and offers it as before. */
const RELEASE_HELPS: readonly Why[] = ['unreviewed', 'other', 'unknown'];

/** The word of the engine as one of `WHYS`; `null` for anything else: only a known word chooses a sentence. */
export function whyFrom(value: unknown): Why | null {
  return WHYS.find((w) => w === value) ?? null;
}

/** The sentence for a reason. */
export function whyKey(why: Why): Key {
  return `why.${why}`;
}

/**
 * The reason of a refused run that no release changes (GitHub gave the guard no answer, a pull request, an event the
 * runner does not take, a foreign actor, a hook without facts): the row says it was refused and why, and offers no
 * release. `null` for a run that waits for its release, was released here, or was not refused; never in solo mode.
 */
export function refusedFor(guards: Guards | null, row: Refusable): Why | null {
  if (row.refused === null || row.why == null || RELEASE_HELPS.includes(row.why)) return null;
  return guardFor(guards, row.github)?.mode === 'solo' ? null : row.why;
}

/**
 * The commits this page released with every refused run started again, by repository (lower case). Only what the
 * engine answered for a release of this page: nothing is assumed about a release made elsewhere.
 */
export type Released = Readonly<Record<string, string>>;

/**
 * The refused commit of a row when this page released exactly it and its runs were started again: the row says so
 * until the engine reports the new run. `null` for any other commit of the repository.
 */
export function restartedFor(row: Refusable, released: Released): string | null {
  if (row.refused === null || row.github === null) return null;
  return released[row.github.toLowerCase()] === row.refused ? row.refused : null;
}

/** The short word of a guard. */
export function guardWord(guard: Guard | null): Key {
  if (!guard?.mode) return 'guard.unknown';
  if (guard.flipped !== null && (guard.mode === 'auto' || guard.mode === 'always')) return 'guard.ended';
  return `guard.${guard.mode}`;
}

/** What ended solo mode, and the day. */
export function endedBy(end: SoloEnd, t: (key: Key) => string): string {
  const by = end.by.length > 0 ? end.by.map((f) => t(`guard.by.${f}`)).join(', ') : t('guard.by.unknown');
  return end.day === null ? by : `${by} (${end.day})`;
}

/** The sentence that says what the mode means. */
export function guardTip(guard: Guard | null): Key {
  return guard?.mode ? `tip.guard.${guard.mode}` : 'tip.guard.unknown';
}
