// A run another app asks for (hub-desktop): `testing-desktop open --run <key> [--file <file>]` opens the page with
// `#pair=<code>&run=<key>&file=<file>`. The page only offers the run: it names the repository and the file and starts
// nothing until the person confirms (`POST /api/testing/run/start`, the same route as the button of a repository).
//
// The fragment is read before the pairing code leaves the address (`takePairingCode` takes the whole fragment out).
// What does not have the form the hub would accept is dropped as a whole: no offer, nothing sent.

import { readRoute } from 'appkit-ui/route';
import { fileTextProblem } from './run';

/** A run a link asks for: the key of a repository of the fleet and, if given, a part of a spec file name. */
export interface RunLink {
  key: string;
  file: string | null;
}

/** The longest key the hub takes (`engine::is_repo_key`). */
const KEY_MAX = 140;

/**
 * Whether `key` has the form of a key of the fleet, as `engine::is_repo_key` of the hub checks it: a name of letters,
 * digits, `_`, `.` and `-` (not `.` or `..`), a `-` and twelve hex digits. Whether the fleet has it is a later check.
 */
export function isRepoKey(key: string): boolean {
  if (key.length > KEY_MAX) return false;
  const at = key.lastIndexOf('-');
  if (at < 0) return false;
  const name = key.slice(0, at);
  const hash = key.slice(at + 1);
  return name !== '' && name !== '.' && name !== '..' && /^[A-Za-z0-9_.-]+$/.test(name) && /^[0-9a-fA-F]{12}$/.test(hash);
}

/** Whether the fragment has a part `name=…` at all, readable or not. */
function hasPart(hash: string, name: string): boolean {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  return text.split('&').some((part) => part === name || part.startsWith(`${name}=`));
}

/**
 * The run a fragment asks for, or null. `run` names the repository and must have the form of a key; `file` is
 * optional and must be a plain part of a spec file name (`fileTextProblem`). A `file` that is not plain drops the
 * whole link: a run of the suite was not what was asked for.
 */
export function readRunLink(hash: string): RunLink | null {
  const route = readRoute(hash);
  const key = route.run;
  if (key === undefined || !isRepoKey(key)) return null;
  const file = route.file;
  // A `file` part the route cannot read (empty, a broken escape, a control character) is still a file that was asked
  // for: not the suite.
  if (file === undefined) return hasPart(hash, 'file') ? null : { key, file: null };
  if (fileTextProblem(file) !== null) return null;
  return { key, file };
}

/** A commit a link names: the plain name of its repository and 7 to 40 hex digits. */
export interface CommitName {
  repo: string;
  sha: string;
}

/** The most commits one link names (`commits::MAX_COMMITS` of the hub). */
const COMMITS_MAX = 20;

/**
 * The commits another app wants to see the CI state of (`testing-desktop open --commits`, from tasks-desktop), or
 * null: `commits=<repo>:<sha>,…`. One part of another form drops the whole link. The longest list is longer than a
 * route takes for one value (`readRoute`), so it is read here.
 */
export function readCommitsLink(hash: string): CommitName[] | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  const list = text.split('&').find((part) => part.startsWith('commits='))?.slice('commits='.length);
  if (list === undefined) return null;
  const parts = list.split(',');
  if (parts.length > COMMITS_MAX) return null;
  const found = new Map<string, CommitName>();
  for (const part of parts) {
    const m = /^(?!-|\.{1,2}:)([A-Za-z0-9_.-]{1,100}):([0-9a-fA-F]{7,40})$/.exec(part);
    if (!m?.[1] || !m[2]) return null;
    const sha = m[2].toLowerCase();
    found.set(`${m[1]}:${sha}`, { repo: m[1], sha });
  }
  return [...found.values()];
}

/**
 * The machine another app asks to show (`testing-desktop open --machine`, from tasks-desktop), or null: its id or its name
 * in the list of testing.nvim, a plain name as the hub takes it (`app::MachineAsk`).
 */
export function readMachineLink(hash: string): string | null {
  const name = readRoute(hash).machine;
  return name !== undefined && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(name) ? name : null;
}
