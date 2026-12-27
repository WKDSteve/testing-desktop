// The test cases of a folder the person chose, for the editor of the web variant: the routes of the hub the editor
// calls (`CasesSource`), answered in the page. The folder is read and written through the File System Access API; the
// core of the editor (WebAssembly, src/web/core.ts) checks every file and makes every text written, as the hub's core
// does, so a file saved here is the file the hub would have saved. What only the hub knows is left out: there is no
// git here, so no row says whether it differs from the last commit.

import { ApiError } from 'appkit-ui/client';
import type { CasesSource } from '../lib/editor.svelte';
import { kindOf } from '../lib/editor';
import type { DirHandleLike, FileHandleLike } from 'appkit-web/folder';
import type { Core } from './core';

/** The folder of the cases as the source uses it: plain file names. */
export interface CaseFolder {
  /** The names of the files in the folder (not of folders in it). */
  names(): Promise<string[]>;
  /**
   * The text of a file, or null when there is none of that name. A folder may answer from what it read before while
   * the file's `lastModified` and `size` are still those it read (`handleFolder`); `fresh` reads the file itself.
   */
  read(name: string, fresh?: boolean): Promise<string | null>;
  /** Write a file whole, made when it is not there. */
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}

/** The largest file read, as the core's `MAX_BYTES`. */
const MAX_BYTES = 1024 * 1024;

/**
 * A folder of File System Access. A text read is kept with the `lastModified` and `size` of its file and read again
 * only when one of them changed: the overview, a check while typing (its modules) and a rename ask for files of the
 * folder again and again, and the metadata of a file is cheap where its text is not. A change from outside changes
 * them; a save of the page and a removal take the kept text away, and a fresh read (the digest before a write,
 * `FolderCasesSource`) reads past it.
 */
export function handleFolder(dir: FileSystemDirectoryHandle): CaseFolder {
  const kept = new Map<string, { lastModified: number; size: number; text: string }>();
  return {
    async names() {
      const out: string[] = [];
      for await (const [name, handle] of dir.entries()) if (handle.kind === 'file') out.push(name);
      return out;
    },
    async read(name, fresh = false) {
      let handle: FileSystemFileHandle;
      try {
        handle = await dir.getFileHandle(name);
      } catch (error) {
        if (error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')) {
          kept.delete(name);
          return null;
        }
        throw error;
      }
      const file = await handle.getFile();
      const before = kept.get(name);
      if (!fresh && before && before.lastModified === file.lastModified && before.size === file.size) return before.text;
      // larger than a file of the schema may be: read only past the limit, the core refuses it by its length
      const text = file.size > MAX_BYTES ? 'x'.repeat(MAX_BYTES + 1) : await file.text();
      kept.set(name, { lastModified: file.lastModified, size: file.size, text });
      return text;
    },
    async write(name, text) {
      kept.delete(name);
      const handle = await dir.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      try {
        await writable.write(text);
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => undefined);
        throw error;
      }
    },
    async remove(name) {
      kept.delete(name);
      await dir.removeEntry(name);
    },
  };
}

/**
 * The cases of a folder a browser without File System Access gave through an input: read once, held in memory. A
 * save cannot go back into the folder; it changes the file here and hands its text to `download` (the page offers it
 * as a download).
 */
export async function downloadFolder(root: DirHandleLike, download: (name: string, text: string) => void): Promise<CaseFolder> {
  const sub = async (dir: DirHandleLike, name: string): Promise<DirHandleLike | null> => {
    for await (const entry of dir.values()) if (entry.kind === 'directory' && entry.name === name) return entry;
    return null;
  };
  const tests = await sub(root, 'TESTS');
  const dir = (tests && (await sub(tests, 'cases'))) ?? root;
  const files = new Map<string, string>();
  for await (const entry of dir.values()) {
    if (entry.kind !== 'file' || kindOf(entry.name) === null) continue;
    const file = await (entry as FileHandleLike).getFile();
    files.set(entry.name, file.size > MAX_BYTES ? 'x'.repeat(MAX_BYTES + 1) : new TextDecoder().decode(await file.arrayBuffer()));
  }
  return {
    names: () => Promise.resolve([...files.keys()]),
    read: (name) => Promise.resolve(files.get(name) ?? null),
    write: (name, text) => {
      files.set(name, text);
      download(name, text);
      return Promise.resolve();
    },
    remove: () => Promise.reject(new ApiError(422, 'refused', READ_ONLY)),
  };
}

/** Why a rename that changes only the case of a name is refused here. */
export const CASE_ONLY = 'a rename that changes only upper and lower case is not possible in the browser: rename the file by hand';

/** Why a folder read through an input takes no rename and no delete. */
export const READ_ONLY = 'this browser cannot write to the folder: a save is a download, a rename or a delete is not possible';

const isMissing = (error: unknown): boolean => error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError');

/** The folder at `path` below `root`, or null when a part of it is not there. */
async function below(root: FileSystemDirectoryHandle, path: readonly string[]): Promise<FileSystemDirectoryHandle | null> {
  let dir = root;
  try {
    for (const name of path) dir = await dir.getDirectoryHandle(name);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  return dir;
}

/** A folder that is made with the first file written into it: looking at a repository writes nothing into it. */
function laterFolder(root: FileSystemDirectoryHandle, path: readonly string[]): CaseFolder {
  let made: CaseFolder | null = null;
  // another program may have made it since: looked for again until it is there
  const there = async (): Promise<CaseFolder | null> => {
    if (made) return made;
    const dir = await below(root, path);
    return dir && (made = handleFolder(dir));
  };
  return {
    names: async () => (await (await there())?.names()) ?? [],
    read: async (name, fresh) => (await (await there())?.read(name, fresh)) ?? null,
    async write(name, text) {
      let dir = root;
      for (const part of path) dir = await dir.getDirectoryHandle(part, { create: true });
      made ??= handleFolder(dir);
      await made.write(name, text);
    },
    async remove(name) {
      await (await there())?.remove(name);
    },
  };
}

/**
 * The folder of the cases in the folder the person chose. Its `TESTS/cases` when it has one; itself when it is a folder
 * of cases (it holds a file of the schema, or is named `cases`); else the `TESTS/cases` it will get with the first case,
 * where a CI of the repository runs it.
 */
export async function caseFolderOf(root: FileSystemDirectoryHandle): Promise<CaseFolder> {
  const existing = await below(root, ['TESTS', 'cases']);
  if (existing) return handleFolder(existing);
  const itself = handleFolder(root);
  if (root.name === 'cases' || (await itself.names()).some((name) => kindOf(name) !== null)) return itself;
  return laterFolder(root, root.name === 'TESTS' ? ['cases'] : ['TESTS', 'cases']);
}

/** The digest of a text, as the hub gives one: SHA-256 of its UTF-8 bytes, in hex. */
export async function digestOf(text: string): Promise<string> {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The words of a problem of the core as the hub says it: `file: at: message`. */
function said(problem: unknown): string {
  const p = record(problem);
  const at = typeof p['at'] === 'string' && p['at'] !== '' ? `${p['at']}: ` : '';
  return `${String(p['file'] ?? '')}: ${at}${String(p['message'] ?? '')}`;
}

const notFound = () => new ApiError(404, 'not_found', 'no such file');
const changed = () => new ApiError(409, 'changed', 'the file changed since it was read');

/** The routes of the editor over one folder; the key of a repository is not needed (there is one folder). */
export class FolderCasesSource implements CasesSource {
  /** `readOnly`: the folder came through an input (`downloadFolder`): no rename and no delete. */
  constructor(
    private readonly folder: CaseFolder,
    private readonly core: Core,
    private readonly readOnly = false,
  ) {}

  /** The texts of the files of the schema in the folder, by name. */
  private async texts(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const name of (await this.folder.names()).filter((n) => kindOf(n) !== null).sort()) {
      const text = await this.folder.read(name);
      if (text !== null) out[name] = text;
    }
    return out;
  }

  /**
   * The files a read or a check of one file needs (`files` of the core): the texts of the modules, which a case uses,
   * and of every other file of the schema only its name, which a list names (the core reads no other text). A check
   * while typing then sends the core a few modules, not the whole folder.
   */
  private async needed(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const name of (await this.folder.names()).filter((n) => kindOf(n) !== null).sort()) {
      if (kindOf(name)?.kind !== 'module') {
        out[name] = '';
        continue;
      }
      const text = await this.folder.read(name);
      if (text !== null) out[name] = text;
    }
    return out;
  }

  /** The core's answer; an answer `{ error }` is a mistake of this page, not of the file. */
  private ask(request: Record<string, unknown>): Record<string, unknown> {
    const answer = this.core.call(request);
    if (typeof answer['error'] === 'string') throw new Error(`the core: ${answer['error']}`);
    return answer;
  }

  /** The text of a file and its digest; both null when there is no such file. */
  private async current(file: string): Promise<{ text: string | null; digest: string | null }> {
    // read past what the folder keeps: the digest decides whether a write goes over a file (409)
    const text = await this.folder.read(file, true);
    return { text, digest: text === null ? null : await digestOf(text) };
  }

  /** The text of a file that is there and still the one read (`digest`): else 404, or 409. */
  private async unchanged(file: string, digest: string): Promise<string> {
    const now = await this.current(file);
    if (now.text === null) throw notFound();
    if (now.digest !== digest) throw changed();
    return now.text;
  }

  async cases(_key: string): Promise<unknown> {
    // one call for the folder: the core reads the modules a case uses once, not once for every file
    const a = this.ask({ op: 'cases', files: await this.texts() });
    return { schema: 1, kind: 'hub.cases', files: Array.isArray(a['files']) ? a['files'] : [] };
  }

  // no git in the page: no row says whether it differs from the last commit
  casesChanged(_key: string): Promise<unknown> {
    return Promise.resolve({ schema: 1, kind: 'hub.cases-changed', files: null });
  }

  async caseFile(_key: string, file: string): Promise<unknown> {
    const { text, digest } = await this.current(file);
    if (text === null) throw notFound();
    const a = this.ask({ op: 'read', file, text, files: await this.needed() });
    return { schema: 1, kind: 'hub.case-file', file, digest, doc: a['doc'], refused: a['refused'], problems: a['problems'], canonical: a['canonical'] };
  }

  async caseWrite(_key: string, file: string, digest: string | null, doc: unknown): Promise<unknown> {
    const a = this.ask({ op: 'check', file, doc, files: await this.needed() });
    if (a['refused'] !== null || typeof a['text'] !== 'string') throw new ApiError(422, 'refused', said(a['refused']));
    // a new file is written on no digest; a file that came or changed since is not written over
    if ((await this.current(file)).digest !== digest) throw changed();
    await this.folder.write(file, a['text']);
    return { schema: 1, kind: 'hub.case-written', file, digest: await digestOf(a['text']), problems: a['problems'] };
  }

  async caseCheck(_key: string, file: string, doc: unknown): Promise<unknown> {
    const a = this.ask({ op: 'check', file, doc, files: await this.needed() });
    return { schema: 1, kind: 'hub.case-check', file, refused: a['refused'], problems: a['problems'] };
  }

  caseCatalog(engine: string): Promise<unknown> {
    const a = this.core.call({ op: 'catalog', engine });
    if (typeof a['error'] === 'string') return Promise.reject(new ApiError(404, 'not_found', 'no such engine'));
    return Promise.resolve({ ...a, schema: 1, kind: 'hub.case-catalog' });
  }

  async caseRename(_key: string, file: string, digest: string, to: string): Promise<unknown> {
    if (this.readOnly) throw new ApiError(422, 'refused', READ_ONLY);
    await this.unchanged(file, digest);
    const names = await this.folder.names();
    const a = this.ask({ op: 'rename', from: file, to, files: await this.texts() });
    const refused = record(a['refused']);
    if (typeof refused['code'] === 'string') {
      throw new ApiError(refused['code'] === 'taken' ? 409 : 422, refused['code'], String(refused['message']));
    }
    const changes = (Array.isArray(a['changes']) ? a['changes'] : []).map(record);
    const [first, ...rest] = changes;
    if (!first || typeof first['name'] !== 'string' || typeof first['text'] !== 'string') {
      return { schema: 1, kind: 'hub.case-moved', file, to: file, digest, along: [] };
    }
    // A name that differs only in case is the same file where the file system does not tell them apart, and File System
    // Access cannot rename a file: the new text would go into the file of the old name. The hub renames it first.
    if (first['name'].toLowerCase() === file.toLowerCase()) throw new ApiError(422, 'refused', CASE_ONLY);
    if (names.some((n) => n.toLowerCase() === (first['name'] as string).toLowerCase())) {
      throw new ApiError(409, 'taken', 'a file of that name is there already');
    }
    await this.folder.write(first['name'], first['text']);
    const along: string[] = [];
    for (const c of rest) {
      const name = String(c['name']);
      if (typeof c['text'] === 'string') {
        await this.folder.write(name, c['text']);
        along.push(name);
      } else {
        await this.folder.remove(name);
      }
    }
    return { schema: 1, kind: 'hub.case-moved', file, to: first['name'], digest: await digestOf(first['text']), along };
  }

  async caseDelete(_key: string, file: string, digest: string): Promise<unknown> {
    if (this.readOnly) throw new ApiError(422, 'refused', READ_ONLY);
    await this.unchanged(file, digest);
    await this.folder.remove(file);
    return { schema: 1, kind: 'hub.case-moved', file, to: null, digest: null, along: [] };
  }
}
