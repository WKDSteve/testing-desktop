// The editor of the test cases of one repository: what the page holds of the folder `TESTS/cases` (the rows, the cases
// of each list, the file that is open) and every change, each of which is one call of the hub that writes a file
// through its core. The page never writes a file itself and never checks one: the hub's answers say what is wrong.

import { ApiError } from 'appkit-ui/client';
import { casesOf, fileName, kindOf, loadedFrom, moved, newDoc, rowsFrom, type FileKind, type FileRow, type Loaded } from './editor';
import { messageOf } from './reader.svelte';

/** The routes of the hub the editor uses (`HubSource` has them). */
export interface CasesSource {
  cases(key: string): Promise<unknown>;
  caseFile(key: string, file: string): Promise<unknown>;
  caseWrite(key: string, file: string, digest: string | null, doc: unknown): Promise<unknown>;
  caseCheck(key: string, file: string, doc: unknown): Promise<unknown>;
  caseCatalog(engine: string): Promise<unknown>;
  caseRename(key: string, file: string, digest: string, to: string): Promise<unknown>;
  caseDelete(key: string, file: string, digest: string): Promise<unknown>;
}

/** What went wrong with the last change, in words of the page (`i18n` keys `editor.error.*`) and the hub's message. */
export interface EditorError {
  code: 'changed' | 'taken' | 'bad_id' | 'refused' | 'other';
  message: string;
}

export function errorOf(error: unknown): EditorError {
  if (error instanceof ApiError) {
    const code = error.code === 'changed' || error.code === 'taken' || error.code === 'bad_id' || error.code === 'refused' ? error.code : 'other';
    return { code, message: error.message };
  }
  return { code: 'other', message: messageOf(error) };
}

const text = (v: unknown, key: string): string | null => {
  const x = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : null;
  return typeof x === 'string' ? x : null;
};

export class Editor {
  /** The files of the folder; `null` until read. */
  rows = $state<FileRow[] | null>(null);
  /** Why the folder could not be read. */
  failure = $state<string | null>(null);
  /** The lists as read (their cases are the children in the tree), by file. */
  lists = $state<Record<string, Loaded>>({});
  /** The file that is open on the right. */
  open = $state<Loaded | null>(null);
  /** What went wrong with the last change; `null` once one went through. */
  error = $state<EditorError | null>(null);
  /** What the last change did, for the live region of the page. */
  done = $state<{ what: 'created' | 'renamed' | 'deleted' | 'moved' | 'saved'; file: string } | null>(null);

  constructor(
    readonly source: CasesSource,
    readonly key: string,
  ) {}

  /** The cases of each list, as far as the lists were read. */
  get members(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [file, loaded] of Object.entries(this.lists)) out[file] = casesOf(loaded.doc);
    return out;
  }

  /** Read the folder, and every list in it (their cases are part of the tree). */
  async load(): Promise<void> {
    try {
      const rows = rowsFrom(await this.source.cases(this.key));
      const lists: Record<string, Loaded> = {};
      await Promise.all(
        rows
          .filter((r) => r.kind === 'list')
          .map(async (r) => {
            try {
              lists[r.file] = loadedFrom(await this.source.caseFile(this.key, r.file), r.file);
            } catch {
              // a list that cannot be read now shows without its cases
            }
          }),
      );
      this.rows = rows;
      this.lists = lists;
      this.failure = null;
      // the open file may have changed by another hand or been renamed: read it again, or let it go
      if (this.open && !rows.some((r) => r.file === this.open?.file)) this.open = null;
    } catch (error) {
      this.failure = messageOf(error);
    }
  }

  /** Open a file on the right. */
  async openFile(file: string): Promise<void> {
    try {
      this.open = loadedFrom(await this.source.caseFile(this.key, file), file);
      this.error = null;
    } catch (error) {
      this.error = errorOf(error);
    }
  }

  private async change(what: NonNullable<Editor['done']>['what'], file: string, act: () => Promise<string | null>): Promise<boolean> {
    try {
      const opened = await act();
      this.error = null;
      await this.load();
      if (opened) await this.openFile(opened);
      // said once the page shows the new state, not before
      this.done = { what, file: opened ?? file };
      return true;
    } catch (error) {
      this.error = errorOf(error);
      // what the folder is now: a file changed by another hand shows as it is
      await this.load();
      return false;
    }
  }

  /** A new file of a kind; it opens. */
  create(kind: FileKind, id: string, title: string, engine: string): Promise<boolean> {
    const file = fileName(kind, id);
    return this.change('created', file, async () => {
      await this.source.caseWrite(this.key, file, null, newDoc(kind, id, title, engine));
      return file;
    });
  }

  /** A file under a new id, with the lists and cases that name it. */
  rename(file: string, to: string): Promise<boolean> {
    return this.change('renamed', file, async () => {
      const digest = await this.digestOf(file);
      const answer = await this.source.caseRename(this.key, file, digest, to);
      const renamed = text(answer, 'to') ?? file;
      return this.open?.file === file ? renamed : null;
    });
  }

  /** Take a file away. */
  remove(file: string): Promise<boolean> {
    return this.change('deleted', file, async () => {
      const digest = await this.digestOf(file);
      await this.source.caseDelete(this.key, file, digest);
      if (this.open?.file === file) this.open = null;
      return null;
    });
  }

  /** The digest of a file as last read; a file not read yet is read now. */
  private async digestOf(file: string): Promise<string> {
    const held = this.open?.file === file ? this.open : this.lists[file];
    if (held?.digest) return held.digest;
    const read = loadedFrom(await this.source.caseFile(this.key, file), file);
    if (!read.digest) throw new Error('the file has no digest');
    return read.digest;
  }

  /** Write the cases of a list as `cases`. */
  private writeList(list: string, cases: string[]): Promise<boolean> {
    const loaded = this.lists[list];
    if (!loaded?.doc) return Promise.resolve(false);
    return this.change('moved', list, async () => {
      await this.source.caseWrite(this.key, list, loaded.digest, { ...loaded.doc, cases });
      return this.open?.file === list ? list : null;
    });
  }

  /** Move the case at `from` of a list to `to`. */
  moveMember(list: string, from: number, to: number): Promise<boolean> {
    const cases = casesOf(this.lists[list]?.doc ?? null);
    if (to < 0 || to >= cases.length || from === to) return Promise.resolve(false);
    return this.writeList(list, moved(cases, from, to));
  }

  /** Put a case at the end of a list (or at `at`). */
  addToList(list: string, file: string, at?: number): Promise<boolean> {
    const id = kindOf(file);
    if (id?.kind !== 'case') return Promise.resolve(false);
    const cases = casesOf(this.lists[list]?.doc ?? null);
    const next = [...cases];
    next.splice(at ?? next.length, 0, id.id);
    return this.writeList(list, next);
  }

  /** Take the case at `index` out of a list (the case itself stays). */
  removeFromList(list: string, index: number): Promise<boolean> {
    const cases = casesOf(this.lists[list]?.doc ?? null);
    if (index < 0 || index >= cases.length) return Promise.resolve(false);
    return this.writeList(
      list,
      cases.filter((_, i) => i !== index),
    );
  }
}
