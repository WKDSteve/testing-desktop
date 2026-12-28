// The editor of the test cases of one repository: what the page holds of the folder `TESTS/cases` (the rows, the cases
// of each list, the file that is open) and every change, each of which is one call of the hub that writes a file
// through its core. The page never writes a file itself and never checks one: the hub's answers say what is wrong.

import { ApiError } from 'appkit-ui/client';
import { casesOf, changedFrom, featuresFrom, fileName, kindOf, loadedFrom, moved, newDoc, problemFrom, problemsFrom, resultsFrom, rowsFrom, withChanged, type Feature, type FileKind, type FileRow, type LastResult, type Loaded, type Problem } from './editor';
import { caseEngines, CASE_ENGINES } from './head';
import { stepsForModule } from './modules';
import { catalogFrom, targetsOf, type Catalog } from './steps';
import { messageOf } from './reader.svelte';
// the words of the editor come with its chunk, not with the start of the page
import './i18n-editor';

/** The routes of the hub the editor uses (`HubSource` has them). */
export interface CasesSource {
  cases(key: string): Promise<unknown>;
  casesChanged(key: string): Promise<unknown>;
  caseFile(key: string, file: string): Promise<unknown>;
  caseWrite(key: string, file: string, digest: string | null, doc: unknown): Promise<unknown>;
  caseCheck(key: string, file: string, doc: unknown): Promise<unknown>;
  caseCatalog(engine: string): Promise<unknown>;
  caseRename(key: string, file: string, digest: string, to: string): Promise<unknown>;
  caseDelete(key: string, file: string, digest: string): Promise<unknown>;
  /** Write a case as the hand-written sheet of its id, by the engine; a source without an engine (the web page) has none. */
  caseSheet?(key: string, file: string, digest: string): Promise<unknown>;
  /** A scan of a page or a window by the engine (`testing-scan/1`); a source without an engine (the web page) has none. */
  caseScan?(key: string, app: string | null, open: string | null, engine: string | null): Promise<unknown>;
  /** The windows of the running programs, and a scan of one of them (`pick`: the person points at an element). */
  caseWindows?(key: string): Promise<unknown>;
  caseScanWindow?(key: string, window: string, pick: boolean): Promise<unknown>;
}

/** What went wrong with the last change, in words of the page (`i18n` keys `editor.error.*`) and the hub's message. */
export interface EditorError {
  code: 'changed' | 'conflict' | 'taken' | 'bad_id' | 'refused' | 'unsaved' | 'module_empty' | 'module_engine' | 'other';
  message: string;
}

export function errorOf(error: unknown): EditorError {
  if (error instanceof ApiError) {
    const code = error.code === 'changed' || error.code === 'taken' || error.code === 'bad_id' || error.code === 'refused' ? error.code : 'other';
    return { code, message: error.message };
  }
  return { code: 'other', message: messageOf(error) };
}

/** How long the page waits after a change before it asks the core what is wrong with the draft. */
export const CHECK_MS = 250;

const text = (v: unknown, key: string): string | null => {
  const x = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : null;
  return typeof x === 'string' ? x : null;
};

export class Editor {
  /** The files of the folder; `null` until read. */
  rows = $state<FileRow[] | null>(null);
  /** The files that differ from the last commit, as the engine said last; `null` while it has not. */
  private changedFiles: Set<string> | null = null;
  /** The last question on them: an older answer is not taken. */
  private changedAsk = 0;
  /**
   * The last result of each case that ran, as the engine keeps them (asked with what differs: `cases/changed`);
   * `null` while it has not said. They outlive a run and a restart of the hub.
   */
  results = $state<LastResult[] | null>(null);
  /** The feature catalog of the repository, which a case names one of; `null`: it has none, or none is known. */
  features = $state<Feature[] | null>(null);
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

  /** The open file as it is being edited; `null` while none is open (or it is no file of the schema). */
  draft = $state<Record<string, unknown> | null>(null);
  /** The draft differs from the file. */
  dirty = $state(false);
  /** What the core says of the draft (or of the file as read): its problems, and why it would not be written. */
  checked = $state<{ problems: Problem[]; refused: Problem | null }>({ problems: [], refused: null });
  /** The catalog of the engine of the open case; `null` until read, and for a file that is no case. */
  catalog = $state<Catalog | null>(null);
  /** The engines a case can have: those of the first catalog read (the engine's own list), `CASE_ENGINES` before. */
  engines = $state<readonly string[]>(CASE_ENGINES);
  /** The modules of the folder as read, by id (their targets are what a step can take). */
  modules = $state<Record<string, Loaded>>({});
  /**
   * The catalog and the modules of the file just opened are being read (`prepare`); `null` once they are. Until then a
   * module the table names is not said to be missing, and a module dropped in waits for them.
   */
  preparing = $state<Promise<void> | null>(null);
  /** A file the person asked to open while the draft had changes: the page asks what to do with them. */
  leaving = $state<string | null>(null);
  /** Where the person asked to go from the editor (back, the overview, another repository) while the draft had
   * changes: the page asks what to do with them, as for `leaving`. */
  exit = $state<(() => void) | null>(null);
  /**
   * The draft could not be saved: the file was changed by another hand since it was read (`409 changed`). `theirs` is
   * the file as it is now (`null`: it is gone); the page offers to read it (dropping the draft), to write the draft over
   * it, or to compare the two.
   */
  conflict = $state<{ file: string; theirs: Loaded | null } | null>(null);
  /** A key per step of the draft, so that a row keeps its inputs when the steps move. */
  stepKeys = $state<number[]>([]);
  /** The steps with a breakpoint, by their key: a breakpoint stays on its step when the steps move. */
  breakKeys = $state<number[]>([]);

  /** How often a file was read into the draft (opened, its changes dropped): what a field holds of its own (a text
   * that is no value yet) goes with each read. */
  reads = $state(0);

  private nextKey = 0;
  private breakFile: string | null = null;
  private catalogs: Record<string, Catalog> = {};
  private checkTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly source: CasesSource,
    readonly key: string,
  ) {}

  /** The steps of the draft (a case), or none. */
  get steps(): Record<string, unknown>[] {
    const steps = this.draft?.['steps'];
    return Array.isArray(steps) ? (steps as Record<string, unknown>[]) : [];
  }

  /**
   * The number (from 1) of the first step that is no object (`"open x"`, `null`, a list), or `null` when every step is
   * one. The core reads such a file with a problem; the table cannot show it, so the page shows the problems instead.
   */
  get unreadableStep(): number | null {
    const i = this.steps.findIndex((s) => typeof s !== 'object' || s === null || Array.isArray(s));
    return i < 0 ? null : i + 1;
  }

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
      this.rows = withChanged(rows, this.changedFiles);
      this.lists = lists;
      this.failure = null;
      // what differs from the last commit comes after: the engine answers one question at a time
      void this.readChanged();
      // the open file may have been renamed or deleted by another hand: let it go (a file the editor's own rename
      // changed along is read again by the rename)
      if (this.open && !rows.some((r) => r.file === this.open?.file)) {
        this.open = null;
        this.draft = null;
        this.dirty = false;
      }
    } catch (error) {
      this.failure = messageOf(error);
    }
  }

  /**
   * Open a file on the right. With changes in the draft of another file the page asks first (`leaving`); `force` drops
   * them.
   */
  async openFile(file: string, force = false): Promise<void> {
    if (this.dirty && !force) {
      // the file of the draft itself stays as it is being edited; another one asks first
      if (this.open?.file !== file) this.leaving = file;
      return;
    }
    try {
      const loaded = loadedFrom(await this.source.caseFile(this.key, file), file);
      this.open = loaded;
      this.leaving = null;
      this.error = null;
      this.take(loaded);
      const preparing = this.prepare();
      this.preparing = preparing;
      try {
        await preparing;
      } finally {
        if (this.preparing === preparing) this.preparing = null;
      }
    } catch (error) {
      this.error = errorOf(error);
    }
  }

  /** The draft of a file as read. */
  private take(loaded: Loaded): void {
    clearTimeout(this.checkTimer);
    this.conflict = null;
    this.draft = loaded.doc ? (structuredClone($state.snapshot(loaded.doc)) as Record<string, unknown>) : null;
    this.dirty = false;
    this.reads += 1;
    this.checked = { problems: loaded.problems, refused: loaded.refused };
    // the breakpoints of the file stay on their steps when it is read again (saved, changes dropped); another file has
    // none
    const kept = loaded.file === this.breakFile ? this.breaks : [];
    this.stepKeys = this.steps.map(() => this.nextKey++);
    this.breakKeys = kept.filter((n) => n <= this.stepKeys.length).map((n) => this.stepKeys[n - 1] as number);
    this.breakFile = loaded.file;
  }

  /** The numbers of the steps with a breakpoint, as a run counts them (1 is the first), in order. */
  get breaks(): number[] {
    return this.stepKeys.flatMap((k, i) => (this.breakKeys.includes(k) ? [i + 1] : []));
  }

  /** Whether the step at `i` (from 0) has a breakpoint. */
  hasBreak(i: number): boolean {
    const k = this.stepKeys[i];
    return k !== undefined && this.breakKeys.includes(k);
  }

  /**
   * A breakpoint on the step at `i` (from 0), or none. It is the page's, not the file's: a run of the case gets it at
   * its start. Whether the step has one now; `null` for no such step.
   */
  toggleBreak(i: number): boolean | null {
    const k = this.stepKeys[i];
    if (k === undefined) return null;
    const on = !this.breakKeys.includes(k);
    this.breakKeys = on ? [...this.breakKeys, k] : this.breakKeys.filter((b) => b !== k);
    return on;
  }

  /** The catalog of the engine of the open case, and the modules of the folder. */
  private async prepare(): Promise<void> {
    const engine = this.draft?.['kind'] === 'case' && typeof this.draft['engine'] === 'string' ? this.draft['engine'] : null;
    this.catalog = engine ? await this.catalogFor(engine) : null;
    await this.readModules();
  }

  /** The catalog of an engine, read once. */
  async catalogFor(engine: string): Promise<Catalog | null> {
    const held = this.catalogs[engine];
    if (held) return held;
    try {
      const catalog = catalogFrom(await this.source.caseCatalog(engine));
      if (catalog) {
        this.catalogs[engine] = catalog;
        this.engines = caseEngines(catalog);
      }
      return catalog;
    } catch {
      return null;
    }
  }

  /** Read every module of the folder again (a module that cannot be read now is left out). */
  async readModules(): Promise<void> {
    const modules: Record<string, Loaded> = {};
    await Promise.all(
      (this.rows ?? [])
        .filter((r) => r.kind === 'module' && r.id)
        .map(async (r) => {
          try {
            modules[r.id as string] = loadedFrom(await this.source.caseFile(this.key, r.file), r.file);
          } catch {
            // left out
          }
        }),
    );
    this.modules = modules;
  }

  /** The draft changed: it is dirty now, and the core is asked about it a moment later. */
  edit(doc: Record<string, unknown>): void {
    this.draft = doc;
    this.dirty = true;
    clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => void this.checkNow(), CHECK_MS);
  }

  /** A field of the head changed (`undefined` takes it out); a new engine brings its catalog. */
  setHead(field: string, value: unknown): void {
    if (!this.draft) return;
    const next = { ...this.draft };
    if (value === undefined) delete next[field];
    else next[field] = value;
    this.edit(next);
    if (field === 'engine' && typeof value === 'string' && next['kind'] === 'case') {
      void this.catalogFor(value).then((c) => {
        if (this.draft?.['engine'] === value) this.catalog = c;
      });
    }
  }

  private withSteps(steps: Record<string, unknown>[], keys: number[]): void {
    if (!this.draft) return;
    this.stepKeys = keys;
    this.edit({ ...this.draft, steps });
  }

  setStep(i: number, step: Record<string, unknown>): void {
    const steps = [...this.steps];
    if (i < 0 || i >= steps.length) return;
    steps[i] = step;
    this.withSteps(steps, this.stepKeys);
  }

  /** Put steps in at `at` (the end when it is past it). */
  insertSteps(at: number, added: Record<string, unknown>[]): void {
    const steps = [...this.steps];
    const keys = [...this.stepKeys];
    const place = Math.max(0, Math.min(at, steps.length));
    steps.splice(place, 0, ...added);
    keys.splice(place, 0, ...added.map(() => this.nextKey++));
    this.withSteps(steps, keys);
  }

  removeStep(i: number): void {
    if (i < 0 || i >= this.steps.length) return;
    this.withSteps(
      this.steps.filter((_, n) => n !== i),
      this.stepKeys.filter((_, n) => n !== i),
    );
  }

  moveStep(from: number, to: number): void {
    const size = this.steps.length;
    if (from < 0 || from >= size || to < 0 || to >= size || from === to) return;
    this.withSteps(moved(this.steps, from, to), moved(this.stepKeys, from, to));
  }

  /** The names of the targets of each module as read, by id. */
  get targets(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [id, loaded] of Object.entries(this.modules)) out[id] = targetsOf(loaded.doc).map(([name]) => name);
    return out;
  }

  /**
   * Use a module in the open case: a module step at `at` (the end without), its first target with the first action that
   * takes a target, its other targets as rows to give an action. A module of another engine, or one without a target,
   * is refused and says so. Dropped in while the catalog and the modules of the file are still being read, it waits for
   * them (a module step needs both); a file opened in the meantime takes none.
   */
  async insertModule(id: string, at?: number): Promise<boolean> {
    const preparing = this.preparing;
    if (preparing) {
      const file = this.open?.file;
      await preparing;
      if (this.open?.file !== file) return false;
    }
    if (this.draft?.['kind'] !== 'case') return false;
    const module = this.modules[id]?.doc ?? null;
    if (module && module['engine'] !== this.draft['engine']) {
      this.error = { code: 'module_engine', message: id };
      return false;
    }
    const steps = stepsForModule(id, this.targets[id] ?? [], this.catalog);
    if (steps.length === 0) {
      this.error = { code: 'module_empty', message: id };
      return false;
    }
    this.error = null;
    this.insertSteps(at ?? this.steps.length, steps);
    return true;
  }

  /** Ask the core what is wrong with the draft; an answer for a draft that changed since is dropped. */
  async checkNow(): Promise<void> {
    clearTimeout(this.checkTimer);
    const doc = this.draft;
    const file = this.open?.file;
    if (!doc || !file) return;
    try {
      const answer = await this.source.caseCheck(this.key, file, doc);
      if (this.draft !== doc) return;
      const a = typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {};
      this.checked = { problems: problemsFrom(a['problems']), refused: problemFrom(a['refused']) };
    } catch {
      // the marks stay as they were; the save says what the core thinks
    }
  }

  /** Write the draft as the open file, on the digest it was read with. */
  async save(): Promise<boolean> {
    const open = this.open;
    const doc = this.draft;
    if (!open || !doc) return false;
    clearTimeout(this.checkTimer);
    try {
      const answer = await this.source.caseWrite(this.key, open.file, open.digest, doc);
      const problems = problemsFrom(typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>)['problems'] : null);
      // another file opened while it was written: the file is saved, but the open file and its draft are the other's
      if (this.open?.file !== open.file) {
        this.done = { what: 'saved', file: open.file };
        await this.load();
        return true;
      }
      this.open = { ...open, digest: text(answer, 'digest'), doc, problems, refused: null };
      if (this.draft === doc) {
        this.dirty = false;
        this.checked = { problems, refused: null };
      }
      this.error = null;
      this.conflict = null;
      this.done = { what: 'saved', file: open.file };
      await this.load();
      return true;
    } catch (error) {
      const said = errorOf(error);
      if (said.code !== 'changed') {
        this.error = said;
        return false;
      }
      // the draft stays; what the file is now comes along, so that the page can offer what to do
      let theirs: Loaded | null;
      try {
        theirs = loadedFrom(await this.source.caseFile(this.key, open.file), open.file);
      } catch {
        theirs = null;
      }
      // another file opened in the meantime: this answer is not its own
      if (this.open?.file !== open.file) return false;
      this.conflict = { file: open.file, theirs };
      this.error = { code: 'conflict', message: open.file };
      return false;
    }
  }

  /**
   * The answer to `conflict`: read the file as it is now (the draft is dropped), write the draft over it (on the digest
   * of the file as it is now), or keep the draft and do neither yet.
   */
  async resolveConflict(choice: 'reload' | 'overwrite' | 'keep'): Promise<boolean> {
    const conflict = this.conflict;
    const open = this.open;
    if (!conflict || open?.file !== conflict.file) return false;
    this.conflict = null;
    if (choice === 'keep') {
      this.error = null;
      return true;
    }
    if (choice === 'reload') {
      this.error = null;
      await this.discard();
      return true;
    }
    // the file as it was when the conflict was told: a change after that is refused again, and asks again
    this.open = { ...open, digest: conflict.theirs?.digest ?? null };
    return this.save();
  }

  /**
   * Ask the engine which files differ from the last commit, and mark the rows; the same answer carries the last
   * result of each case (a newer question wins). A failed question keeps the results already known: a run that ended
   * is no less over because the engine was busy.
   */
  async readChanged(): Promise<void> {
    const ask = ++this.changedAsk;
    let answer: unknown = null;
    let failed = false;
    try {
      answer = await this.source.casesChanged(this.key);
    } catch {
      failed = true;
    }
    if (ask !== this.changedAsk) return;
    const files = failed ? null : changedFrom(answer);
    this.changedFiles = files;
    if (this.rows) this.rows = withChanged(this.rows, files);
    if (failed) return;
    this.results = resultsFrom(answer);
    this.features = featuresFrom(answer);
  }

  /**
   * Write the open test case, as it was read, as the hand-written sheet of its id: the engine writes it and never over
   * a file. The answer is the sheet, or what the engine said against it. The case stays as it is.
   */
  async asSheet(): Promise<{ sheet: string } | { error: EditorError }> {
    const digest = this.open?.digest;
    if (!this.open || !digest || !this.source.caseSheet) return { error: { code: 'other', message: '' } };
    try {
      return { sheet: text(await this.source.caseSheet(this.key, this.open.file, digest), 'sheet') ?? '' };
    } catch (e) {
      return { error: errorOf(e) };
    }
  }

  /** The last result of the case in this file (below `TESTS/cases`), or `null` when it never ran or none is known. */
  lastOf(file: string): LastResult | null {
    return this.results?.find((r) => r.file === file) ?? null;
  }

  /** The last result of the case with this id, or `null`; ids are unique in a folder, the newest wins if not. */
  lastById(id: string): LastResult | null {
    let best: LastResult | null = null;
    for (const r of this.results ?? []) if (r.id === id && (best === null || r.ts > best.ts)) best = r;
    return best;
  }

  /**
   * The page is about to be closed or reloaded (`beforeunload`): with changes in the draft the browser asks first, as
   * the editor asks before it is left; without, it goes.
   */
  guardUnload(event: Pick<Event, 'preventDefault'>): boolean {
    if (!this.dirty) return false;
    event.preventDefault();
    return true;
  }

  /** Drop the changes of the draft: the file as it is now. */
  discard(): Promise<void> {
    const file = this.open?.file;
    this.dirty = false;
    return file ? this.openFile(file, true) : Promise.resolve();
  }

  /** The answer to `leaving` or `exit`: save or drop the changes and go on (to the other file, out of the editor), or
   * stay. */
  async leave(choice: 'save' | 'drop' | 'stay'): Promise<void> {
    const to = this.leaving;
    const away = this.exit;
    this.leaving = null;
    this.exit = null;
    if ((!to && !away) || choice === 'stay') return;
    if (choice === 'save' && !(await this.save())) return;
    // dropped: what goes on does not ask again
    this.dirty = false;
    if (to) await this.openFile(to, true);
    away?.();
  }

  private async change(what: NonNullable<Editor['done']>['what'], file: string, act: () => Promise<string | null>): Promise<boolean> {
    try {
      const opened = await act();
      this.error = null;
      await this.load();
      // a draft with changes (of another file: a rename or a delete of its own file is refused) is not dropped: the
      // page asks first, as for any other file
      if (opened) await this.openFile(opened, !this.dirty);
      // the modules may have changed with it (a module renamed, the module steps of a case along)
      else if (this.open) await this.readModules();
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

  /** A new file of a kind, a case with its first steps; it opens. */
  create(kind: FileKind, id: string, title: string, engine: string, steps: readonly Record<string, unknown>[] = []): Promise<boolean> {
    const file = fileName(kind, id);
    return this.change('created', file, async () => {
      await this.source.caseWrite(this.key, file, null, newDoc(kind, id, title, engine, steps));
      return file;
    });
  }

  /** The open file has changes that a rename or a delete would lose. */
  private unsaved(file: string): boolean {
    if (!this.dirty || this.open?.file !== file) return false;
    this.error = { code: 'unsaved', message: file };
    return true;
  }

  /**
   * A file under a new id, with the lists and cases that name it. The hub may change the open file along (`along`):
   * with changes in the draft the rename is refused (they would be written over an old digest), without them the
   * open file is read again.
   */
  rename(file: string, to: string): Promise<boolean> {
    if (this.unsaved(this.open?.file ?? file)) return Promise.resolve(false);
    return this.change('renamed', file, async () => {
      const digest = await this.digestOf(file);
      const answer = await this.source.caseRename(this.key, file, digest, to);
      const renamed = text(answer, 'to') ?? file;
      const listed = typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>)['along'] : null;
      const along: unknown[] = Array.isArray(listed) ? listed : [];
      const open = this.open?.file;
      if (open === file) return renamed;
      return open !== undefined && along.includes(open) ? open : null;
    });
  }

  /** Take a file away. */
  remove(file: string): Promise<boolean> {
    if (this.unsaved(file)) return Promise.resolve(false);
    return this.change('deleted', file, async () => {
      const digest = await this.digestOf(file);
      await this.source.caseDelete(this.key, file, digest);
      if (this.open?.file === file) {
        this.open = null;
        this.draft = null;
      }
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
