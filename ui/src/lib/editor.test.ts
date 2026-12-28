import { describe, expect, it, vi } from 'vitest';
import { ApiError } from 'appkit-ui/client';
import { changedFrom, featuresFrom, DIFF_MAX_LINES, diffLines, docLines, fileName, type DiffLine, isId, kindOf, loadedFrom, moved, newDoc, resultsFrom, rowsFrom, treeKey, treeOf, visibleNodes, withChanged } from './editor';
import { Editor, type CasesSource } from './editor.svelte';

const ROWS = {
  files: [
    { file: 'login.module.json', kind: 'module', id: 'login', title: 'The form', engine: 'browser', problems: 0 },
    { file: 'sign-in.case.json', kind: 'case', id: 'sign-in', title: 'Sign in', engine: 'browser', problems: 2 },
    { file: 'smoke.list.json', kind: 'list', id: 'smoke', title: 'Smoke', engine: null, problems: 0 },
    { file: 'torn.case.json', refused: 'not JSON' },
    { file: '../escape.case.json', kind: 'case' },
    'nonsense',
  ],
};

describe('the files of the test cases', () => {
  it('reads the rows of the hub and leaves out what is no file of the schema', () => {
    const rows = rowsFrom(ROWS);
    expect(rows.map((r) => r.file)).toEqual(['login.module.json', 'sign-in.case.json', 'smoke.list.json', 'torn.case.json']);
    expect(rows[3]).toMatchObject({ kind: null, refused: 'not JSON', problems: 0, changed: null });
    // what differs from the last commit is not the listing's to say: it comes from cases/changed
    const said = rowsFrom({ files: [{ file: 'a.case.json', kind: 'case' }, { file: 'b.case.json', kind: 'case' }] });
    expect(said.map((r) => r.changed)).toEqual([null, null]);
    const changed = changedFrom({ files: ['a.case.json', 7, 'gone.case.json'] });
    expect(withChanged(said, changed).map((r) => r.changed)).toEqual([true, false]);
    // an engine that could not tell: nothing is said
    for (const none of [{ files: null }, null, { files: 'a.case.json' }]) expect(changedFrom(none)).toBeNull();
    expect(withChanged(said, null).map((r) => r.changed)).toEqual([null, null]);
    expect(rowsFrom(null)).toEqual([]);
  });

  it('tells ids and file names apart as the core does', () => {
    expect(isId('sign-in.v2')).toBe(true);
    for (const bad of ['', '-x', '.x', 'a/b', 'a b', '..']) expect(isId(bad), bad).toBe(false);
    expect(fileName('module', 'login')).toBe('login.module.json');
    expect(kindOf('smoke.list.json')).toEqual({ kind: 'list', id: 'smoke' });
    expect(kindOf('x.sheet.lua')).toBeNull();
    expect(kindOf('.case.json')).toBeNull();
  });

  it('makes a new file with the head the schema asks for', () => {
    expect(newDoc('case', 'a', 'A', 'browser')).toEqual({ schema: 'testing-case/1', kind: 'case', id: 'a', title: 'A', engine: 'browser', steps: [] });
    expect(newDoc('module', 'm', 'M', 'desktop')).toMatchObject({ kind: 'module', engine: 'desktop', targets: {} });
    expect(newDoc('list', 'l', 'L', '')).toEqual({ schema: 'testing-case/1', kind: 'list', id: 'l', title: 'L', cases: [] });
  });

  it('compares the file with the draft line by line', () => {
    const show = (lines: DiffLine[]): string[] => lines.map((l) => `${{ same: ' ', del: '-', add: '+' }[l.kind]}${l.text}`);
    expect(show(diffLines(['a', 'b', 'c'], ['a', 'b', 'c']))).toEqual([' a', ' b', ' c']);
    expect(show(diffLines(['a', 'b', 'c'], ['a', 'x', 'c']))).toEqual([' a', '-b', '+x', ' c']);
    expect(show(diffLines(['a', 'b', 'c', 'd'], ['a', 'c', 'd', 'e']))).toEqual([' a', '-b', ' c', ' d', '+e']);
    expect(show(diffLines([], ['a']))).toEqual(['+a']);
    expect(show(diffLines(['a'], []))).toEqual(['-a']);
    // the lines in common are the longest run, not the first match
    expect(show(diffLines(['x', 'a', 'b', 'c'], ['a', 'b', 'c', 'x']))).toEqual(['-x', ' a', ' b', ' c', '+x']);
    // every line of both sides is there once, in order
    const before = ['1', '2', '3', '4', '5', '6'];
    const after = ['0', '2', '4', '3', '6', '7'];
    const d = diffLines(before, after);
    expect(d.filter((l) => l.kind !== 'add').map((l) => l.text)).toEqual(before);
    expect(d.filter((l) => l.kind !== 'del').map((l) => l.text)).toEqual(after);
    // two large sides: no table of every pair, one side and then the other between what they share at the ends
    const big = (n: number, tag: string): string[] => Array.from({ length: n }, (_, i) => `${tag}${i}`);
    const huge = diffLines(['h', ...big(DIFF_MAX_LINES + 1, 'a'), 't'], ['h', ...big(DIFF_MAX_LINES + 1, 'b'), 't']);
    expect(huge.length).toBe(2 * (DIFF_MAX_LINES + 1) + 2);
    expect(huge[1]?.kind).toBe('del');
    expect(huge[DIFF_MAX_LINES + 2]?.kind).toBe('add');
    // a document as indented JSON, one field per line
    expect(docLines({ a: 1, b: [2] })).toEqual(['{', '  "a": 1,', '  "b": [', '    2', '  ]', '}']);
    expect(docLines(null)).toEqual(['null']);
  });

  it('moves an item of a list and clamps the place', () => {
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a', 'b'], 0, 9)).toEqual(['b', 'a']);
    expect(moved(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });
});

describe('the tree of the editor', () => {
  const rows = rowsFrom(ROWS);
  const tree = treeOf(rows, { 'smoke.list.json': ['sign-in', 'gone'] });

  it('has a group per kind, the files by name and the cases of a list under it', () => {
    expect(tree.map((g) => g.key)).toEqual(['group:case', 'group:module', 'group:list']);
    expect(tree[0]!.children.map((n) => n.file)).toEqual(['sign-in.case.json', 'torn.case.json']);
    const list = tree[2]!.children[0]!;
    expect(list.children.map((m) => [m.label, m.member?.index])).toEqual([
      ['sign-in', 0],
      ['gone', 1],
    ]);
  });

  it('shows the children of an open node only, with their level and place', () => {
    const open = new Set(['group:case', 'group:list']);
    const shown = visibleNodes(tree, (k) => open.has(k));
    expect(shown.map((v) => v.node.key)).toEqual([
      'group:case',
      'file:sign-in.case.json',
      'file:torn.case.json',
      'group:module',
      'group:list',
      'file:smoke.list.json',
    ]);
    expect(shown[1]).toMatchObject({ level: 2, setsize: 2, posinset: 1, parent: 'group:case' });
  });

  it('walks with the keys of a tree', () => {
    const open = new Set(['group:case', 'group:list']);
    const isOpen = (k: string): boolean => open.has(k);
    const shown = visibleNodes(tree, isOpen);
    expect(treeKey(shown, 'group:case', 'ArrowDown', isOpen)).toEqual({ focus: 'file:sign-in.case.json' });
    expect(treeKey(shown, 'file:sign-in.case.json', 'ArrowLeft', isOpen)).toEqual({ focus: 'group:case' });
    expect(treeKey(shown, 'group:case', 'ArrowLeft', isOpen)).toEqual({ collapse: 'group:case' });
    expect(treeKey(shown, 'group:module', 'ArrowRight', isOpen)).toEqual({ expand: 'group:module' });
    expect(treeKey(shown, 'group:case', 'ArrowRight', isOpen)).toEqual({ focus: 'file:sign-in.case.json' });
    expect(treeKey(shown, 'file:smoke.list.json', 'ArrowRight', isOpen)).toEqual({ expand: 'file:smoke.list.json' });
    expect(treeKey(shown, 'file:torn.case.json', 'End', isOpen)).toEqual({ focus: 'file:smoke.list.json' });
    expect(treeKey(shown, 'file:smoke.list.json', 'ArrowDown', isOpen)).toBeNull();
    expect(treeKey(shown, 'file:torn.case.json', 'x', isOpen)).toBeNull();
  });
});

/** A folder of files held in memory, answered as the hub answers. */
class FakeCases implements CasesSource {
  docs = new Map<string, { doc: Record<string, unknown>; digest: string }>();
  calls: string[] = [];
  private n = 0;

  put(file: string, doc: Record<string, unknown>): void {
    this.docs.set(file, { doc, digest: `d${++this.n}` });
  }

  /** The answer of cases/changed: what the engine says, an error, or a question it has not answered yet. */
  changed: () => Promise<unknown> = () => Promise.resolve({ files: null });
  casesChanged(): Promise<unknown> {
    return this.changed();
  }

  cases(): Promise<unknown> {
    const files = [...this.docs.entries()].sort().map(([file, { doc }]) => ({ file, kind: doc['kind'], id: doc['id'], title: doc['title'], problems: 0 }));
    return Promise.resolve({ files });
  }
  caseFile(_key: string, file: string): Promise<unknown> {
    const held = this.docs.get(file);
    if (!held) return Promise.reject(new ApiError(404, 'not_found', 'no such file'));
    return Promise.resolve({ file, digest: held.digest, doc: held.doc, refused: null, problems: [] });
  }
  caseWrite(_key: string, file: string, digest: string | null, doc: unknown): Promise<unknown> {
    this.calls.push(`write ${file}`);
    if ((this.docs.get(file)?.digest ?? null) !== digest) return Promise.reject(new ApiError(409, 'changed', 'the file changed since it was read'));
    this.put(file, doc as Record<string, unknown>);
    return Promise.resolve({ file, digest: this.docs.get(file)?.digest, problems: [] });
  }
  caseCheck(): Promise<unknown> {
    return Promise.resolve({ refused: null, problems: [] });
  }
  caseCatalog(_engine: string): Promise<unknown> {
    return Promise.resolve({ steps: [] });
  }
  caseRename(_key: string, file: string, digest: string, to: string): Promise<unknown> {
    this.calls.push(`rename ${file} ${to}`);
    const held = this.docs.get(file);
    if (held?.digest !== digest) return Promise.reject(new ApiError(409, 'changed', 'changed'));
    const kind = kindOf(file)?.kind ?? 'case';
    this.docs.delete(file);
    this.put(fileName(kind, to), { ...held.doc, id: to });
    return Promise.resolve({ to: fileName(kind, to) });
  }
  caseDelete(_key: string, file: string, digest: string): Promise<unknown> {
    this.calls.push(`delete ${file}`);
    if (this.docs.get(file)?.digest !== digest) return Promise.reject(new ApiError(409, 'changed', 'changed'));
    this.docs.delete(file);
    return Promise.resolve({});
  }
}

function folder(): FakeCases {
  const f = new FakeCases();
  f.put('a.case.json', newDoc('case', 'a', 'A', 'browser'));
  f.put('b.case.json', newDoc('case', 'b', 'B', 'browser'));
  f.put('smoke.list.json', { ...newDoc('list', 'smoke', 'Smoke', ''), cases: ['a', 'b'] });
  return f;
}

describe('the editor of the test cases', () => {
  it('reads the folder with the cases of every list', async () => {
    const editor = new Editor(folder(), 'k');
    await editor.load();
    expect(editor.rows?.map((r) => r.file)).toEqual(['a.case.json', 'b.case.json', 'smoke.list.json']);
    expect(editor.members).toEqual({ 'smoke.list.json': ['a', 'b'] });
  });

  it('creates a file as a new one and opens it', async () => {
    const source = folder();
    const editor = new Editor(source, 'k');
    await editor.load();
    expect(await editor.create('module', 'login', 'Login', 'browser')).toBe(true);
    expect(source.docs.get('login.module.json')?.doc).toMatchObject({ kind: 'module', engine: 'browser', targets: {} });
    expect(editor.open?.file).toBe('login.module.json');
    expect(editor.done).toEqual({ what: 'created', file: 'login.module.json' });
    // a second one of the name is refused by the hub, and says so
    expect(await editor.create('module', 'login', 'Login', 'browser')).toBe(false);
    expect(editor.error?.code).toBe('changed');
  });

  it('moves, adds and takes out the cases of a list on the digest it read', async () => {
    const source = folder();
    const editor = new Editor(source, 'k');
    await editor.load();
    expect(await editor.moveMember('smoke.list.json', 0, 1)).toBe(true);
    expect(editor.members['smoke.list.json']).toEqual(['b', 'a']);
    expect(await editor.addToList('smoke.list.json', 'a.case.json', 0)).toBe(true);
    expect(editor.members['smoke.list.json']).toEqual(['a', 'b', 'a']);
    expect(await editor.removeFromList('smoke.list.json', 2)).toBe(true);
    expect(editor.members['smoke.list.json']).toEqual(['a', 'b']);
    // nothing to do: no write
    source.calls = [];
    expect(await editor.moveMember('smoke.list.json', 0, 5)).toBe(false);
    expect(await editor.addToList('smoke.list.json', 'smoke.list.json')).toBe(false);
    expect(source.calls).toEqual([]);
    // the list changed by another hand: refused, and the page reads what it is now
    source.put('smoke.list.json', { ...newDoc('list', 'smoke', 'Smoke', ''), cases: ['b'] });
    expect(await editor.moveMember('smoke.list.json', 0, 1)).toBe(false);
    expect(editor.error?.code).toBe('changed');
    expect(editor.members['smoke.list.json']).toEqual(['b']);
  });

  it('renames the open file and keeps it open under its new name, and deletes', async () => {
    const source = folder();
    const editor = new Editor(source, 'k');
    await editor.load();
    await editor.openFile('a.case.json');
    expect(await editor.rename('a.case.json', 'alpha')).toBe(true);
    expect(editor.open?.file).toBe('alpha.case.json');
    expect(editor.done).toEqual({ what: 'renamed', file: 'alpha.case.json' });
    expect(await editor.remove('alpha.case.json')).toBe(true);
    expect(editor.open).toBeNull();
    expect(editor.rows?.map((r) => r.file)).toEqual(['b.case.json', 'smoke.list.json']);
  });

  it('says why the folder could not be read', async () => {
    const source = folder();
    source.cases = () => Promise.reject(new ApiError(502, 'engine_protocol', 'no folder'));
    const editor = new Editor(source, 'k');
    await editor.load();
    expect(editor.failure).toBe('engine_protocol: no folder');
    expect(editor.rows).toBeNull();
  });
});

describe('a file as read', () => {
  it('takes the document, the digest and the problems', () => {
    const l = loadedFrom(
      { digest: 'sha256:1', doc: { kind: 'case' }, refused: null, problems: [{ step: 2, field: 'click', at: 'steps[2].click', message: 'x' }, { nope: 1 }] },
      'a.case.json',
    );
    expect(l).toEqual({ file: 'a.case.json', digest: 'sha256:1', doc: { kind: 'case' }, refused: null, problems: [{ step: 2, field: 'click', at: 'steps[2].click', message: 'x' }] });
    expect(loadedFrom({ doc: null, refused: { message: 'not JSON', at: '' } }, 'b.case.json').refused?.message).toBe('not JSON');
  });
});

describe('the files that differ from the last commit', () => {
  it('come after the files: the tree does not wait for the engine, and a newer answer wins', async () => {
    const source = new FakeCases();
    source.put('a.case.json', newDoc('case', 'a', 'A', 'browser'));
    source.put('b.case.json', newDoc('case', 'b', 'B', 'browser'));
    const answers: ((v: unknown) => void)[] = [];
    source.changed = () => new Promise((resolve) => answers.push(resolve));
    const editor = new Editor(source, 'k');
    // the engine has not answered: the files are there, unmarked
    await editor.load();
    expect(editor.rows?.map((r) => r.changed)).toEqual([null, null]);
    expect(answers).toHaveLength(1);
    // a second read asks again; the first answer comes late and is not taken
    await editor.load();
    answers[1]?.({ files: ['b.case.json'] });
    await vi.waitFor(() => expect(editor.rows?.map((r) => r.changed)).toEqual([false, true]));
    answers[0]?.({ files: ['a.case.json'] });
    await Promise.resolve();
    expect(editor.rows?.map((r) => r.changed)).toEqual([false, true]);
    // the next read keeps the marks it knows until the engine answers again
    await editor.load();
    expect(editor.rows?.map((r) => r.changed)).toEqual([false, true]);
    // an engine that fails: nothing is said
    answers[2]?.(Promise.reject(new Error('busy')));
    await vi.waitFor(() => expect(editor.rows?.map((r) => r.changed)).toEqual([null, null]));
  });
});

describe('the last result of each case', () => {
  const r = (over: Record<string, unknown>) => ({ file: 'a.case.json', id: 'a', status: 'pass', ts: '2026-12-07T10:00:00Z', duration_ms: 5, ...over });

  it('takes what is of the contract and leaves out the rest', () => {
    expect(resultsFrom({ files: [] })).toBeNull();
    expect(resultsFrom(null)).toBeNull();
    expect(resultsFrom({ results: [] })).toEqual([]);
    expect(featuresFrom({ features: null })).toBeNull();
    expect(featuresFrom({ features: [{ id: 'b', title: 'B' }, { title: 'no id' }, { id: 'a' }] })).toEqual([
      { id: 'b', title: 'B' },
      { id: 'a', title: '' },
    ]);
    const got = resultsFrom({
      results: [
        r({}),
        r({ file: 'b.case.json', id: 'b', status: 'fail', message: 'red at 2', duration_ms: 1840 }),
        r({ status: 'green' }),
        r({ id: 7 }),
        r({ ts: null }),
        r({ duration_ms: -1 }),
        r({ duration_ms: '5' }),
        'x',
      ],
    });
    expect(got).toEqual([
      { file: 'a.case.json', id: 'a', status: 'pass', ts: '2026-12-07T10:00:00Z', message: null, durationMs: 5 },
      { file: 'b.case.json', id: 'b', status: 'fail', ts: '2026-12-07T10:00:00Z', message: 'red at 2', durationMs: 1840 },
    ]);
  });

  it('come with what differs, are found by file and by id, and stay when the engine fails to answer', async () => {
    const source = new FakeCases();
    source.put('a.case.json', newDoc('case', 'a', 'A', 'browser'));
    let answer: () => Promise<unknown> = () =>
      Promise.resolve({
        files: [],
        results: [r({}), r({ file: 'flows/a.case.json', ts: '2026-12-07T11:00:00Z', status: 'skip' })],
      });
    source.changed = () => answer();
    const editor = new Editor(source, 'k');
    expect(editor.results).toBeNull();
    await editor.load();
    await vi.waitFor(() => expect(editor.results).toHaveLength(2));
    expect(editor.lastOf('a.case.json')?.status).toBe('pass');
    expect(editor.lastOf('b.case.json')).toBeNull();
    // the same id twice: the newer one
    expect(editor.lastById('a')?.status).toBe('skip');
    expect(editor.lastById('z')).toBeNull();
    // a question that fails: what differs is unknown again, the results of runs that ended stay
    answer = () => Promise.reject(new Error('busy'));
    await editor.readChanged();
    expect(editor.rows?.map((x) => x.changed)).toEqual([null]);
    expect(editor.results).toHaveLength(2);
    // an engine before the results: nothing is said of past runs
    answer = () => Promise.resolve({ files: [] });
    await editor.readChanged();
    expect(editor.results).toBeNull();
  });
});

describe('the draft of an open case', () => {
  async function opened(): Promise<{ source: FakeCases; editor: Editor }> {
    const source = folder();
    source.put('a.case.json', { ...newDoc('case', 'a', 'A', 'browser'), steps: [{ open: 'x' }, { click: '#b' }] });
    const editor = new Editor(source, 'k');
    await editor.load();
    await editor.openFile('a.case.json');
    return { source, editor };
  }

  it('edits steps with keys that follow them, and asks the core about the draft', async () => {
    const { source, editor } = await opened();
    const keys = [...editor.stepKeys];
    expect(editor.dirty).toBe(false);
    editor.moveStep(0, 1);
    expect(editor.steps).toEqual([{ click: '#b' }, { open: 'x' }]);
    expect(editor.stepKeys).toEqual([keys[1], keys[0]]);
    editor.insertSteps(1, [{ wait: 'y' }]);
    editor.removeStep(0);
    expect(editor.steps).toEqual([{ wait: 'y' }, { open: 'x' }]);
    expect(editor.dirty).toBe(true);
    // what the core says of the draft; an answer for an older draft is dropped
    let answer: (v: unknown) => void = () => {};
    source.caseCheck = () => new Promise((resolve) => (answer = resolve));
    const asked = editor.checkNow();
    editor.setStep(0, { wait: 'z' });
    answer({ problems: [{ step: 1, field: 'wait', at: 'steps[1].wait', message: 'old' }], refused: null });
    await asked;
    expect(editor.checked.problems).toEqual([]);
    source.caseCheck = () => Promise.resolve({ problems: [{ step: 1, field: 'wait', at: 'steps[1].wait', message: 'now' }], refused: null });
    await editor.checkNow();
    expect(editor.checked.problems.map((p) => p.message)).toEqual(['now']);
  });

  it('saves on the digest it read, and says so when the file changed since', async () => {
    const { source, editor } = await opened();
    editor.setHead('title', 'Alpha');
    expect(await editor.save()).toBe(true);
    expect(source.docs.get('a.case.json')?.doc['title']).toBe('Alpha');
    expect(editor.dirty).toBe(false);
    expect(editor.done).toEqual({ what: 'saved', file: 'a.case.json' });
    // another hand wrote the file: the save is refused and the draft stays
    source.put('a.case.json', newDoc('case', 'a', 'Other', 'browser'));
    editor.setHead('title', 'Mine');
    expect(await editor.save()).toBe(false);
    expect(editor.error?.code).toBe('conflict');
    expect(editor.conflict?.theirs?.doc?.['title']).toBe('Other');
    expect(editor.draft?.['title']).toBe('Mine');
    expect(editor.dirty).toBe(true);
    // a rename or a delete of the file would lose the draft: refused
    expect(await editor.rename('a.case.json', 'b2')).toBe(false);
    expect(editor.error?.code).toBe('unsaved');
    await editor.discard();
    expect(editor.draft?.['title']).toBe('Other');
    expect(editor.dirty).toBe(false);
  });

  it('offers what to do when the file changed since it was read: read it again, save over it, or keep the draft', async () => {
    const { source, editor } = await opened();
    const otherHand = (title: string): void => source.put('a.case.json', { ...newDoc('case', 'a', title, 'browser'), steps: [{ open: 'x' }] });

    // read it again: the draft goes, the file shows as it is now
    otherHand('Theirs');
    editor.setHead('title', 'Mine');
    expect(await editor.save()).toBe(false);
    expect(editor.conflict).toMatchObject({ file: 'a.case.json', theirs: { digest: source.docs.get('a.case.json')?.digest } });
    expect(await editor.resolveConflict('reload')).toBe(true);
    expect(editor.conflict).toBeNull();
    expect(editor.error).toBeNull();
    expect(editor.draft?.['title']).toBe('Theirs');
    expect(editor.dirty).toBe(false);

    // keep the draft: nothing is written, and the next save asks again
    otherHand('Theirs 2');
    editor.setHead('title', 'Mine 2');
    expect(await editor.save()).toBe(false);
    expect(await editor.resolveConflict('keep')).toBe(true);
    expect(editor.conflict).toBeNull();
    expect(editor.draft?.['title']).toBe('Mine 2');
    expect(editor.dirty).toBe(true);
    expect(source.docs.get('a.case.json')?.doc['title']).toBe('Theirs 2');
    expect(await editor.save()).toBe(false);
    expect(editor.conflict?.file).toBe('a.case.json');

    // save over it: on the digest of the file as it is now, and the draft is the file then
    expect(await editor.resolveConflict('overwrite')).toBe(true);
    expect(source.docs.get('a.case.json')?.doc['title']).toBe('Mine 2');
    expect(editor.conflict).toBeNull();
    expect(editor.dirty).toBe(false);
    expect(editor.done).toEqual({ what: 'saved', file: 'a.case.json' });

    // a change after the conflict was told is not written over: it asks again, with the newer file
    otherHand('Theirs 3');
    editor.setHead('title', 'Mine 3');
    expect(await editor.save()).toBe(false);
    otherHand('Theirs 4');
    expect(await editor.resolveConflict('overwrite')).toBe(false);
    expect(source.docs.get('a.case.json')?.doc['title']).toBe('Theirs 4');
    expect(editor.conflict?.theirs?.doc?.['title']).toBe('Theirs 4');

    // the conflict goes with the file: another file opened (changes dropped) has none
    await editor.openFile('b.case.json', true);
    expect(editor.conflict).toBeNull();
    expect(await editor.resolveConflict('overwrite')).toBe(false);
  });

  it('keeps the file opened while a save was under way: the answer of the save does not take it back', async () => {
    const { source, editor } = await opened();
    editor.setHead('title', 'Mine');
    // the write of a.case.json waits until it is let go
    let letGo: () => void = () => undefined;
    const write = source.caseWrite.bind(source);
    source.caseWrite = (key, file, digest, doc) =>
      new Promise((resolve, reject) => {
        letGo = () => void write(key, file, digest, doc).then(resolve, reject);
      });
    const saving = editor.save();
    await editor.openFile('b.case.json', true);
    letGo();
    expect(await saving).toBe(true);
    expect(source.docs.get('a.case.json')?.doc['title']).toBe('Mine');
    expect(editor.open?.file).toBe('b.case.json');
    source.caseWrite = write;
    // the draft of b is written to b, never over a
    editor.setHead('title', 'B mine');
    expect(await editor.save()).toBe(true);
    expect(source.docs.get('b.case.json')?.doc['title']).toBe('B mine');
    expect(source.docs.get('a.case.json')?.doc['title']).toBe('Mine');
  });

  it('asks before the page is closed or reloaded with changes in the draft, and not without', async () => {
    const { editor } = await opened();
    const event = () => ({ preventDefault: vi.fn<() => void>() });
    const clean = event();
    expect(editor.guardUnload(clean)).toBe(false);
    expect(clean.preventDefault).not.toHaveBeenCalled();
    editor.setHead('title', 'Unsaved');
    const dirty = event();
    expect(editor.guardUnload(dirty)).toBe(true);
    expect(dirty.preventDefault).toHaveBeenCalledOnce();
    // saved: it goes again without a question
    expect(await editor.save()).toBe(true);
    const saved = event();
    expect(editor.guardUnload(saved)).toBe(false);
    expect(saved.preventDefault).not.toHaveBeenCalled();
  });

  it('tells a file deleted since it was read, and saves the draft as a new file when asked', async () => {
    const { source, editor } = await opened();
    source.docs.delete('a.case.json');
    // the hub refuses a write on an old digest of a file that is gone
    editor.setHead('title', 'Kept');
    expect(await editor.save()).toBe(false);
    expect(editor.conflict).toEqual({ file: 'a.case.json', theirs: null });
    expect(await editor.resolveConflict('overwrite')).toBe(true);
    expect(source.docs.get('a.case.json')?.doc['title']).toBe('Kept');
  });

  it('asks before another file opens over changes, and does what the person chose', async () => {
    const { source, editor } = await opened();
    editor.setHead('title', 'Changed');
    await editor.openFile('b.case.json');
    expect(editor.leaving).toBe('b.case.json');
    expect(editor.open?.file).toBe('a.case.json');
    await editor.leave('stay');
    expect(editor.open?.file).toBe('a.case.json');
    expect(editor.dirty).toBe(true);
    await editor.openFile('b.case.json');
    await editor.leave('save');
    expect(source.docs.get('a.case.json')?.doc['title']).toBe('Changed');
    expect(editor.open?.file).toBe('b.case.json');
    editor.setHead('title', 'Dropped');
    await editor.openFile('a.case.json');
    await editor.leave('drop');
    expect(editor.open?.file).toBe('a.case.json');
    expect(source.docs.get('b.case.json')?.doc['title']).toBe('B');
  });

  it('reads the catalog of the engine of the case once, and again for a new engine', async () => {
    const { source, editor } = await opened();
    const asked: string[] = [];
    source.caseCatalog = (engine: string) => {
      asked.push(engine);
      return Promise.resolve({ engine, engines: [engine], steps: [{ action: 'ask', fields: [] }] });
    };
    editor.setHead('engine', 'manual');
    await vi.waitFor(() => expect(editor.catalog?.engine).toBe('manual'));
    editor.setHead('engine', 'manual');
    await editor.catalogFor('manual');
    expect(asked).toEqual(['manual']);
  });

  it('offers the engines of the catalog, and every engine (pty too) before one is read', async () => {
    const { source, editor } = await opened();
    expect(editor.engines).toContain('pty');
    source.caseCatalog = (engine: string) => Promise.resolve({ engine, engines: ['rpc', 'pty', 'manual'], steps: [] });
    await editor.catalogFor('pty');
    expect(editor.engines).toEqual(['rpc', 'pty', 'manual']);
  });
});

describe('a module used in the open case', () => {
  it('starts a module step with its first target, and refuses a module of another engine or without a target', async () => {
    const source = folder();
    source.put('a.case.json', { ...newDoc('case', 'a', 'A', 'browser'), steps: [{ open: 'x' }] });
    source.put('login.module.json', { ...newDoc('module', 'login', 'Login', 'browser'), targets: { user: '#u', pass: '#p' } });
    source.put('app.module.json', { ...newDoc('module', 'app', 'App', 'desktop'), targets: { ok: 'OK' } });
    source.put('none.module.json', newDoc('module', 'none', 'None', 'browser'));
    source.caseCatalog = (engine: string) =>
      Promise.resolve({ engine, engines: [engine], steps: [{ action: 'click', fields: [{ name: 'click', type: 'target', required: true }] }] });
    const editor = new Editor(source, 'k');
    await editor.load();
    await editor.openFile('a.case.json');
    expect(editor.targets).toEqual({ app: ['ok'], login: ['pass', 'user'], none: [] });
    expect(await editor.insertModule('login', 0)).toBe(true);
    expect(editor.steps).toEqual([{ click: { module: 'login', target: 'pass' } }, { open: 'x' }]);
    expect(await editor.insertModule('app')).toBe(false);
    expect(editor.error).toEqual({ code: 'module_engine', message: 'app' });
    expect(await editor.insertModule('none')).toBe(false);
    expect(editor.error).toEqual({ code: 'module_empty', message: 'none' });
    expect(editor.steps).toHaveLength(2);
  });

  it('takes a module dropped in before the modules are read, once they are', async () => {
    const source = folder();
    source.put('a.case.json', { ...newDoc('case', 'a', 'A', 'browser'), steps: [{ click: { module: 'login', target: 'user' } }] });
    source.put('login.module.json', { ...newDoc('module', 'login', 'Login', 'browser'), targets: { user: '#u', pass: '#p' } });
    source.caseCatalog = (engine: string) =>
      Promise.resolve({ engine, engines: [engine], steps: [{ action: 'click', fields: [{ name: 'click', type: 'target', required: true }] }] });
    // the module answers late: the case is open (and its table shown) before the modules are read
    let answer = (): void => {};
    const late = new Promise<void>((resolve) => (answer = resolve));
    const read = source.caseFile.bind(source);
    source.caseFile = async (key: string, file: string) => {
      if (file === 'login.module.json') await late;
      return read(key, file);
    };
    const editor = new Editor(source, 'k');
    await editor.load();
    const opening = editor.openFile('a.case.json');
    await vi.waitFor(() => expect(editor.open?.file).toBe('a.case.json'));
    expect(editor.preparing).not.toBeNull();
    expect(editor.targets).toEqual({});
    const inserted = editor.insertModule('login', 0);
    answer();
    expect(await inserted).toBe(true);
    await opening;
    expect(editor.preparing).toBeNull();
    expect(editor.error).toBeNull();
    expect(editor.steps).toEqual([{ click: { module: 'login', target: 'pass' } }, { click: { module: 'login', target: 'user' } }]);
  });

  it('drops a module dropped in while the modules are read when another file is opened meanwhile', async () => {
    const source = folder();
    source.put('login.module.json', { ...newDoc('module', 'login', 'Login', 'browser'), targets: { user: '#u' } });
    source.caseCatalog = (engine: string) =>
      Promise.resolve({ engine, engines: [engine], steps: [{ action: 'click', fields: [{ name: 'click', type: 'target', required: true }] }] });
    let answer = (): void => {};
    const late = new Promise<void>((resolve) => (answer = resolve));
    const read = source.caseFile.bind(source);
    let first = true;
    source.caseFile = async (key: string, file: string) => {
      if (file === 'login.module.json' && first) {
        first = false;
        await late;
      }
      return read(key, file);
    };
    const editor = new Editor(source, 'k');
    await editor.load();
    const opening = editor.openFile('a.case.json');
    await vi.waitFor(() => expect(editor.open?.file).toBe('a.case.json'));
    const inserted = editor.insertModule('login');
    await editor.openFile('b.case.json');
    answer();
    expect(await inserted).toBe(false);
    await opening;
    expect(editor.open?.file).toBe('b.case.json');
    expect(editor.steps).toEqual([]);
    expect(editor.error).toBeNull();
  });

  it('follows a rename of the module: the open case changed along is read again, and saves on its new digest', async () => {
    const source = folder();
    source.put('a.case.json', { ...newDoc('case', 'a', 'A', 'browser'), steps: [{ click: { module: 'login', target: 'user' } }] });
    source.put('login.module.json', { ...newDoc('module', 'login', 'Login', 'browser'), targets: { user: '#u' } });
    // the hub's rename: the module under its new id, and the case that uses it rewritten (`along`)
    source.caseRename = (_key: string, file: string, digest: string, to: string) => {
      const held = source.docs.get(file);
      if (held?.digest !== digest) return Promise.reject(new ApiError(409, 'changed', 'changed'));
      source.docs.delete(file);
      source.put(fileName('module', to), { ...held.doc, id: to });
      source.put('a.case.json', { ...source.docs.get('a.case.json')!.doc, steps: [{ click: { module: to, target: 'user' } }] });
      return Promise.resolve({ to: fileName('module', to), along: ['a.case.json'] });
    };
    const editor = new Editor(source, 'k');
    await editor.load();
    await editor.openFile('a.case.json');

    // with changes in the draft the rename is refused: they would be written over the old file
    editor.setStep(0, { click: { module: 'login', target: 'user' }, note: 'x' });
    expect(await editor.rename('login.module.json', 'form')).toBe(false);
    expect(editor.error).toEqual({ code: 'unsaved', message: 'a.case.json' });
    expect(source.docs.has('login.module.json')).toBe(true);
    await editor.discard();

    expect(await editor.rename('login.module.json', 'form')).toBe(true);
    expect(editor.steps).toEqual([{ click: { module: 'form', target: 'user' } }]);
    expect(Object.keys(editor.modules)).toEqual(['form']);
    expect(editor.open?.digest).toBe(source.docs.get('a.case.json')!.digest);
    editor.setStep(0, { click: { module: 'form', target: 'user' }, note: 'y' });
    expect(await editor.save()).toBe(true);
  });
});

describe('a draft with changes is never dropped unasked', () => {
  it('stays when its own file is opened again, and when a new file is created', async () => {
    const source = folder();
    const editor = new Editor(source, 'k');
    await editor.load();
    await editor.openFile('a.case.json');
    editor.setHead('title', 'Mine');
    await editor.openFile('a.case.json');
    expect(editor.draft?.['title']).toBe('Mine');
    expect(editor.dirty).toBe(true);
    expect(editor.leaving).toBeNull();
    expect(await editor.create('case', 'c', 'C', 'browser')).toBe(true);
    expect(source.docs.has('c.case.json')).toBe(true);
    // the new file waits behind the question; the draft is still the one with the changes
    expect(editor.open?.file).toBe('a.case.json');
    expect(editor.draft?.['title']).toBe('Mine');
    expect(editor.leaving).toBe('c.case.json');
  });
});

describe('a case with a step that is no object', () => {
  it('names the first such step, so the page shows the problems instead of the table', async () => {
    const source = folder();
    source.put('a.case.json', { ...newDoc('case', 'a', 'A', 'browser'), steps: [{ open: 'x' }, 'open y', null] });
    const editor = new Editor(source, 'k');
    await editor.load();
    await editor.openFile('a.case.json');
    expect(editor.unreadableStep).toBe(2);
    await editor.openFile('b.case.json');
    expect(editor.unreadableStep).toBeNull();
    source.put('b.case.json', { ...newDoc('case', 'b', 'B', 'browser'), steps: [[]] });
    await editor.openFile('b.case.json', true);
    expect(editor.unreadableStep).toBe(1);
  });
});

describe('a file read into the draft', () => {
  it('counts the reads: opened, another file, changes dropped', async () => {
    const editor = new Editor(folder(), 'k');
    await editor.load();
    await editor.openFile('a.case.json');
    const first = editor.reads;
    await editor.openFile('b.case.json');
    expect(editor.reads).toBe(first + 1);
    editor.setStep(0, { open: 'x' });
    await editor.discard();
    expect(editor.reads).toBe(first + 2);
  });
});

describe('breakpoints of the open case', () => {
  it('stay on their steps when the steps move and when the file is saved, and go with another file', async () => {
    const source = folder();
    source.put('a.case.json', { ...newDoc('case', 'a', 'A', 'browser'), steps: [{ open: 'x' }, { open: 'y' }, { open: 'z' }] });
    const editor = new Editor(source, 'k');
    await editor.load();
    await editor.openFile('a.case.json');
    expect(editor.toggleBreak(2)).toBe(true);
    expect(editor.toggleBreak(9)).toBeNull();
    expect(editor.breaks).toEqual([3]);
    editor.moveStep(2, 0);
    expect(editor.breaks).toEqual([1]);
    expect(editor.hasBreak(0)).toBe(true);
    expect(await editor.save()).toBe(true);
    expect(editor.breaks).toEqual([1]);
    // the file read again (opened once more, or its changes dropped): the breakpoints stay on their steps
    await editor.openFile('a.case.json');
    expect(editor.breaks).toEqual([1]);
    editor.setHead('title', 'Other');
    await editor.discard();
    expect(editor.breaks).toEqual([1]);
    expect(editor.toggleBreak(0)).toBe(false);
    expect(editor.breaks).toEqual([]);
    editor.toggleBreak(1);
    await editor.openFile('b.case.json');
    expect(editor.breaks).toEqual([]);
  });
});
