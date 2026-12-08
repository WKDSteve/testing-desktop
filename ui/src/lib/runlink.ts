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
