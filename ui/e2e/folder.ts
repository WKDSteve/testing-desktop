// The files of a folder that tests change, put back after each of them: a test that fails half way leaves what it made,
// and a test after it would fail for that (a case without steps does not load in `testing sheets run`).

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The files below a folder and their bytes, by their path in it. */
export type Files = ReadonlyMap<string, Buffer>;

/** What the folder holds now. */
export function filesOf(dir: string): Files {
  const files = new Map<string, Buffer>();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(path.slice(join(dir, '/').length), readFileSync(path));
  }
  return files;
}

/** The files as they were: what came is removed, what went or changed is written. The names of all that differed. */
export function putBack(dir: string, before: Files): string[] {
  const differed: string[] = [];
  const now = filesOf(dir);
  for (const name of now.keys()) {
    if (before.has(name)) continue;
    rmSync(join(dir, name), { force: true });
    differed.push(name);
  }
  for (const [name, bytes] of before) {
    if (now.get(name)?.equals(bytes) === true) continue;
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    differed.push(name);
  }
  return differed.sort();
}
