// The CI state of commits another app names (tasks-desktop: the commits of a task). `testing-desktop open --commits
// <repo>@<sha>,…` opens the page with `#pair=<code>&commits=<repo>:<sha>,…` (`lib/runlink.ts` reads it); the page shows
// each commit with the state of its run. It asks the hub once for each (`GET ci/commit`), and again only on the button:
// nothing polls. What the hub answers is shown as it is; the page decides nothing about a commit itself.

import type { RemoteState } from './contract';
import { remoteTone, runLink, SYSTEMS, type System, type Tone } from './model';
import type { CommitName } from './runlink';

/** How many commits are asked about side by side: as many as the hub asks the engine at once. */
const AT_ONCE = 2;

/** What is known of one commit. `state` of `ok` is the word of the engine, `unknown` for one this page does not know. */
export type CommitCi =
  | { kind: 'asking' }
  | { kind: 'ok'; state: RemoteState; tone: Tone; link: string | null; refused: boolean; systems: { system: System; tone: Tone }[] }
  /** `no_repo`: no repository of that name in the fleet; the others are words of the hub. */
  | { kind: 'no_repo' | 'unknown_commit' | 'not_asked' | 'unsupported' }
  | { kind: 'failed'; message: string };

export interface CommitRow extends CommitName {
  ci: CommitCi;
}

const STATES: readonly RemoteState[] = ['failure', 'rejected', 'cancelled', 'no_runner', 'unknown', 'waiting_runner', 'queued', 'running', 'success', 'skipped', 'no_run', 'no_github'];
const stateOf = (v: unknown): RemoteState => STATES.find((s) => s === v) ?? 'unknown';
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

/** The answer of `ci/commit` as the page shows it. */
export function commitCiFrom(raw: unknown): CommitCi {
  const doc = obj(raw);
  const status = doc['status'];
  if (status === 'unknown_commit' || status === 'not_asked' || status === 'unsupported') return { kind: status };
  if (status !== 'ok') return { kind: 'failed', message: String(status) };
  const ci = obj(doc['ci']);
  const os = obj(ci['os']);
  const state = stateOf(ci['state']);
  const url = ci['url'];
  return {
    kind: 'ok',
    state,
    tone: remoteTone(state),
    link: runLink(typeof url === 'string' ? url : null),
    refused: ci['guard'] === 'refused',
    systems: SYSTEMS.flatMap((system) => (typeof os[system] === 'string' ? [{ system, tone: remoteTone(stateOf(os[system])) }] : [])),
  };
}

/**
 * Ask about every commit, a few at a time, and give each answer to `take` as it comes. A name two repositories of the
 * fleet share is asked for each until one knows the commit.
 */
export async function askAll(
  commits: readonly CommitName[],
  repos: readonly { name: string; key: string }[],
  ask: (key: string, sha: string) => Promise<unknown>,
  take: (index: number, ci: CommitCi) => void,
): Promise<void> {
  const one = async ({ repo, sha }: CommitName): Promise<CommitCi> => {
    let ci: CommitCi = { kind: 'no_repo' };
    for (const { key } of repos.filter((r) => r.name === repo)) {
      try {
        ci = commitCiFrom(await ask(key, sha));
      } catch (error) {
        ci = { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
      }
      if (ci.kind !== 'unknown_commit') break;
    }
    return ci;
  };
  let next = 0;
  const work = async (): Promise<void> => {
    while (next < commits.length) {
      const index = next++;
      const commit = commits[index];
      if (commit) take(index, await one(commit));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
}
