// How often the functions of a repository ran that no spec names (`GET usage` of the hub, `testing-usage/1` of the engine),
// read without trusting its shape. The order is the engine's, and no number is added up over machines: each belongs to
// its machine and the time that machine was watched.

import { findingsOf, type Finding } from './model';
import type { RepoDoc } from './contract';

export interface UsageMachine {
  name: string;
  from: string;
  to: string;
  sessions: number;
  /** Counted names no function was found for, and the calls behind them. */
  unplaced: { names: number; calls: number };
}

export interface UsageFunction {
  id: string;
  name: string;
  file: string;
  line: number;
  /** `name`: a spec uses the name, but none loads its module. */
  namedBy: 'none' | 'name';
  /** By machine; one that is missing did not watch the function: not known, not 0. */
  runs: Map<string, { calls: number; perSession: number | null }>;
}

export interface Usage {
  machines: UsageMachine[];
  /** Files of the telemetry that could not be read. */
  unread: string[];
  omitted: { none: number; name: number };
  functions: UsageFunction[];
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** The first of each name: the page tells the rows and columns apart by it, and one that is there twice stops it. */
function once<T>(items: T[], nameOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(nameOf(item)) && seen.add(nameOf(item)));
}

/** The counts to show, or `null`: there are none, for whatever reason, and the page then has no such section. */
export function usageFrom(raw: unknown): Usage | null {
  const doc = obj(raw);
  if (doc['status'] !== 'ok') return null;
  const usage = obj(doc['usage']);
  const machines = once(list(usage['machines']).flatMap((m): UsageMachine[] => {
    const { name, from, to, sessions, keys } = obj(m);
    const [n, f, u] = [text(name), text(from), text(to)];
    if (n === null || f === null || u === null) return [];
    const k = obj(keys);
    return [{ name: n, from: f, to: u, sessions: count(sessions), unplaced: { names: count(k['no_module']) + count(k['not_in_source']) + count(k['ambiguous']), calls: count(k['calls_not_placed']) } }];
  }), (m) => m.name);
  // a number without its machine and time says nothing
  if (machines.length === 0) return null;
  const functions = once(list(usage['functions']).flatMap((f): UsageFunction[] => {
    const { id, name, file, line, named_by, runs } = obj(f);
    const [i, n, p] = [text(id), text(name), text(file)];
    if (i === null || n === null || p === null || (named_by !== 'none' && named_by !== 'name')) return [];
    const by = list(runs).flatMap((r): [string, { calls: number; perSession: number | null }][] => {
      const { machine, calls, per_session } = obj(r);
      const on = text(machine);
      return on === null ? [] : [[on, { calls: count(calls), perSession: typeof per_session === 'number' ? count(per_session) : null }]];
    });
    return [{ id: i, name: n, file: p, line: count(line), namedBy: named_by, runs: new Map(by) }];
  }), (f) => f.id);
  const omitted = obj(usage['omitted']);
  return { machines, unread: list(usage['unread']).filter((m): m is string => text(m) !== null), omitted: { none: count(omitted['none']), name: count(omitted['name']) }, functions };
}

/** The finding in the answer of `usage/finding`, or the word of the hub why there is none. */
export function usageFindingFrom(raw: unknown): Finding | string {
  const doc = obj(raw);
  const [finding] = findingsOf({ findings: [doc['finding']] });
  return doc['status'] === 'ok' && finding ? finding : String(doc['status'] ?? 'failed');
}

/**
 * The line of a function on GitHub, when the commit checked out is the one GitHub has on the branch: of another commit
 * the line would be a different one. `null` otherwise; the page then only names file and line.
 */
export function sourceLink(repo: Pick<RepoDoc['repo'], 'head' | 'ci_remote'>, file: string, line: number): string | null {
  const remote = repo.ci_remote;
  const sha = repo.head?.sha;
  if (!remote?.repo || !sha || remote.sha !== sha) return null;
  if (!/^[A-Za-z0-9-]+\/(?!\.)[A-Za-z0-9._-]+$/.test(remote.repo) || !/^[0-9a-f]{40}$/.test(sha)) return null;
  const parts = file.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  return `https://github.com/${remote.repo}/blob/${sha}/${parts.map(encodeURIComponent).join('/')}#L${line}`;
}
