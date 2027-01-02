import { describe, expect, it } from 'vitest';
import { MAX_ELEMENTS, pickable, pickProblems, scanFrom, shownElements, suggestName, windowsFrom, withPicked, type Scan, type ScanElement, frameSteps } from './scan';

const el = (id: number, parent: number | null, depth: number, more: Record<string, unknown>) => ({
  id,
  parent,
  depth,
  testid: null,
  target: null,
  unique: false,
  matches: 0,
  suggested: null,
  ...more,
});

const DOC = {
  schema: 'testing-scan/1',
  engine: 'browser',
  app: null,
  url: 'http://localhost:5173/',
  size: { cols: 1280, rows: 800 },
  scanned_at: '2026-12-07T10:00:00Z',
  elements: [
    el(1, null, 0, { role: 'main', name: '' }),
    el(2, 1, 1, { role: 'form', name: 'Sign in', target: { role: 'form', name: 'Sign in' }, unique: true, matches: 1 }),
    el(3, 2, 2, { role: 'textbox', name: 'User', testid: 'user', target: '[data-testid="user"]', unique: true, matches: 1, suggested: 'user' }),
    el(4, 2, 2, { role: 'button', name: 'Sign in', target: { role: 'button', name: 'Sign in' }, unique: true, matches: 1, suggested: 'sign-in' }),
    el(5, 1, 1, { role: 'link', name: null, text: 'More', target: { role: 'link', name: 'More' }, unique: false, matches: 2 }),
  ],
  problems: ['the frame at #ads did not load'],
};

function read(doc: unknown): Scan {
  const r = scanFrom(JSON.stringify(doc));
  if (!('scan' in r)) throw new Error(r.problem);
  return r.scan;
}

describe('fragile targets and targets in frames', () => {
  const inside = el(2, 1, 1, { role: 'button', name: 'Pay', target: 'div > button', unique: true, matches: 1, fragile: true, frames: ['#shop', 'iframe[name="pay"]'] });
  const doc = { ...DOC, elements: [el(1, null, 0, { role: 'main', name: '' }), inside] };

  it('are read from the scan', () => {
    expect(read(doc).elements.map((e) => [e.fragile, e.frames])).toEqual([
      [false, []],
      [true, ['#shop', 'iframe[name="pay"]']],
    ]);
  });

  it('take no frames from a list that holds something else', () => {
    const odd = { ...doc, elements: [el(1, null, 0, { role: 'main', name: '', frames: ['#a', 3], fragile: 'yes' })] };
    expect(read(odd).elements[0]).toMatchObject({ frames: [], fragile: false });
  });

  it('name the frame steps of a case in order, and the way back', () => {
    expect(frameSteps(['#shop', 'iframe[name="pay"]'])).toEqual({
      before: '{"frame":"#shop"}, {"frame":"iframe[name=\\"pay\\"]"}',
      after: '{"frame":false}',
    });
  });
});

describe('a scan', () => {
  it('is read with its tree, the target of each element, whether it finds it alone, and the problems of the engine', () => {
    const scan = read(DOC);
    expect(scan.engine).toBe('browser');
    expect(scan.source).toBe('http://localhost:5173/');
    expect(scan.problems).toEqual(['the frame at #ads did not load']);
    expect(scan.elements.map((e) => [e.index, e.depth, e.role])).toEqual([
      [0, 0, 'main'],
      [1, 1, 'form'],
      [2, 2, 'textbox'],
      [3, 2, 'button'],
      [4, 1, 'link'],
    ]);
    expect(scan.elements[2]).toMatchObject({ testid: 'user', target: '[data-testid="user"]', unique: true, matches: 1, suggested: 'user' });
    expect(scan.elements.map(pickable)).toEqual([false, true, true, true, false]);
    expect(scan.elements[4]).toMatchObject({ name: '', text: 'More', unique: false, matches: 2 });
    // the app of a window, where there is no address
    expect(read({ ...DOC, url: null, app: 'demo-hub' }).source).toBe('demo-hub');
  });

  it('names the element the person pointed at, and how the pointing ended', () => {
    expect(read(DOC)).toMatchObject({ picked: null, pickEnd: null });
    expect(read({ ...DOC, picked: 4, pick_end: 'taken' })).toMatchObject({ picked: 3, pickEnd: 'taken' });
    expect(read({ ...DOC, picked: null, pick_end: 'timeout' })).toMatchObject({ picked: null, pickEnd: 'timeout' });
    // an element the tree has not, an end nobody knows
    expect(read({ ...DOC, picked: 99, pick_end: 'lost' })).toMatchObject({ picked: null, pickEnd: null });
  });

  it('reads the windows of the running programs, and leaves out what is none', () => {
    const front = { id: '7:42', title: 'Notes', program: 'notes.exe', minimized: false };
    const down = { id: '7:43', title: 'Mail', program: 'mail.exe', minimized: true };
    expect(windowsFrom({ windows: [front, down] })).toEqual([front, down]);
    expect(windowsFrom({ windows: [front, { ...down, id: '7:42' }, { id: 8, title: 'x' }, null, { id: '8:1', title: 'Bare' }] })).toEqual([
      front,
      { id: '8:1', title: 'Bare', program: '', minimized: false },
    ]);
    for (const none of [null, {}, { windows: 'x' }]) expect(windowsFrom(none)).toEqual([]);
  });

  it('says why a file is none', () => {
    const problem = (doc: unknown): string | null => {
      const r = scanFrom(typeof doc === 'string' ? doc : JSON.stringify(doc));
      return 'problem' in r ? r.problem : null;
    };
    expect(problem('{')).toBe('The file is no JSON.');
    expect(problem({ ...DOC, schema: 'testing-case/1' })).toMatch(/no scan/);
    expect(problem({ ...DOC, engine: 'rpc' })).toMatch(/no engine/);
    expect(problem({ ...DOC, elements: {} })).toMatch(/no elements/);
    // a child two deeper than the one before it, a parent that is not the nearest one less deep, an id twice
    expect(problem({ ...DOC, elements: [el(1, null, 0, {}), el(2, 1, 2, {})] })).toBe('Element 2 of the scan is no element of a tree.');
    expect(problem({ ...DOC, elements: [el(1, null, 0, {}), el(2, null, 1, {})] })).toMatch(/Element 2/);
    expect(problem({ ...DOC, elements: [el(1, null, 0, {}), el(2, 1, 1, {}), el(3, 1, 2, {})] })).toMatch(/Element 3/);
    expect(problem({ ...DOC, elements: [el(1, null, 0, {}), el(1, null, 0, {})] })).toMatch(/Element 2/);
    expect(problem({ ...DOC, elements: [el(1, 7, 1, {})] })).toMatch(/Element 1/);
    expect(problem({ ...DOC, elements: [el(1, null, -1, {})] })).toMatch(/Element 1/);
    expect(problem({ ...DOC, elements: Array.from({ length: MAX_ELEMENTS + 1 }, (_, i) => el(i, null, 0, {})) })).toMatch(/more than/);
  });

  it('keeps no target that a step does not take, and none that is unique without a target', () => {
    const scan = read({
      ...DOC,
      elements: [
        el(1, null, 0, { target: '  ', unique: true }),
        el(2, null, 0, { target: {}, unique: true }),
        el(3, null, 0, { target: { role: 'button', name: 7 }, unique: true }),
        el(4, null, 0, { target: ['#a'], unique: true }),
      ],
    });
    expect(scan.elements.map((e) => [e.target, e.unique])).toEqual([
      [null, false],
      [null, false],
      [null, false],
      [null, false],
    ]);
  });

  it('is filtered by role, name or test id, each match with its ancestors', () => {
    const { elements } = read(DOC);
    const shown = (f: string): number[] => shownElements(elements, f).map((e) => e.index);
    expect(shown('')).toEqual([0, 1, 2, 3, 4]);
    expect(shown('USER')).toEqual([0, 1, 2]);
    expect(shown('sign button')).toEqual([0, 1, 3]);
    expect(shown('more')).toEqual([0, 4]);
    expect(shown('nothing')).toEqual([]);
  });
});

describe('the targets picked from a scan', () => {
  const one = (over: Partial<ScanElement>): ScanElement => ({
    index: 0,
    depth: 0,
    role: 'button',
    name: '',
    text: null,
    testid: null,
    target: '#x',
    unique: true,
    matches: 1,
    suggested: null,
    fragile: false,
    frames: [],
    ...over,
  });

  it('are named as the engine suggests, else from the test id, the name or the role, and never twice', () => {
    expect(suggestName(one({ suggested: 'save', testid: 'submit-btn' }), new Set())).toBe('save');
    expect(suggestName(one({ suggested: 'not a name', testid: 'submit-btn' }), new Set())).toBe('submit-btn');
    expect(suggestName(one({ testid: 'submit-btn', name: 'Sign in' }), new Set())).toBe('submit-btn');
    expect(suggestName(one({ name: 'Sign in now!' }), new Set())).toBe('sign-in-now');
    expect(suggestName(one({ name: '', text: 'Read more' }), new Set())).toBe('read-more');
    expect(suggestName(one({ name: '  ' }), new Set())).toBe('button');
    expect(suggestName(one({ name: '—', role: '' }), new Set())).toBe('target');
    expect(suggestName(one({ name: 'Sign in' }), new Set(['sign-in', 'sign-in-2']))).toBe('sign-in-3');
    expect(suggestName(one({ name: 'x'.repeat(60) }), new Set())).toHaveLength(40);
  });

  it('are refused with a name that is none, one the module has, or one picked twice', () => {
    const picks = new Map([
      [1, 'user'],
      [2, 'bad name'],
      [3, 'submit'],
      [4, 'user'],
    ]);
    expect([...pickProblems(picks, new Set(['submit']))]).toEqual([
      [2, 'bad_name'],
      [3, 'taken'],
      [4, 'twice'],
    ]);
  });

  it('join the targets of the module with the target of their element, only one that finds it alone', () => {
    const { elements } = read(DOC);
    const picks = new Map([
      [2, 'user'],
      [3, 'submit'],
    ]);
    expect(withPicked([['password', '#password']], elements, picks)).toEqual([
      ['password', '#password'],
      ['user', '[data-testid="user"]'],
      ['submit', { role: 'button', name: 'Sign in' }],
    ]);
    // a target that finds two elements adds nothing, and neither does an element without one
    expect(withPicked([], elements, new Map([[4, 'more']]))).toEqual([]);
    expect(withPicked([], elements, new Map([[0, 'main']]))).toEqual([]);
  });
});
