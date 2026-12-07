import { describe, expect, it } from 'vitest';
import { MAX_ELEMENTS, pickProblems, scanFrom, shownElements, suggestName, withPicked, type Scan, type ScanElement } from './scan';

const DOC = {
  schema: 'testing-scan/1',
  engine: 'browser',
  source: 'http://localhost:5173/',
  elements: [
    { depth: 0, role: 'main', name: '', target: null },
    { depth: 1, role: 'form', name: 'Sign in', target: { role: 'form', name: 'Sign in' } },
    { depth: 2, role: 'textbox', name: 'User', testid: 'user', target: '[data-testid="user"]' },
    { depth: 2, role: 'button', name: 'Sign in', target: { role: 'button', name: 'Sign in' } },
    { depth: 1, role: 'link', name: 'More', target: null, ambiguous: 'two links named More' },
  ],
};

function read(doc: unknown): Scan {
  const r = scanFrom(JSON.stringify(doc));
  if (!('scan' in r)) throw new Error(r.problem);
  return r.scan;
}

describe('a scan', () => {
  it('is read with its tree, the target of each element and why one has none', () => {
    const scan = read(DOC);
    expect(scan.engine).toBe('browser');
    expect(scan.source).toBe('http://localhost:5173/');
    expect(scan.elements.map((e) => [e.index, e.depth, e.role])).toEqual([
      [0, 0, 'main'],
      [1, 1, 'form'],
      [2, 2, 'textbox'],
      [3, 2, 'button'],
      [4, 1, 'link'],
    ]);
    expect(scan.elements[2]).toMatchObject({ testid: 'user', target: '[data-testid="user"]', ambiguous: null });
    expect(scan.elements[4]).toMatchObject({ target: null, ambiguous: 'two links named More' });
  });

  it('says why a file is none', () => {
    const problem = (text: string): string | null => {
      const r = scanFrom(text);
      return 'problem' in r ? r.problem : null;
    };
    expect(problem('{')).toBe('The file is no JSON.');
    expect(problem(JSON.stringify({ ...DOC, schema: 'testing-case/1' }))).toMatch(/no scan/);
    expect(problem(JSON.stringify({ ...DOC, engine: 'rpc' }))).toMatch(/no engine/);
    expect(problem(JSON.stringify({ ...DOC, elements: {} }))).toMatch(/no elements/);
    // a child two deeper than the one before it is no tree
    expect(problem(JSON.stringify({ ...DOC, elements: [{ depth: 0 }, { depth: 2 }] }))).toBe('Element 2 of the scan is no element of a tree.');
    expect(problem(JSON.stringify({ ...DOC, elements: [{ depth: 1 }] }))).toMatch(/Element 1/);
    expect(problem(JSON.stringify({ ...DOC, elements: [{ depth: -1 }] }))).toMatch(/Element 1/);
    expect(problem(JSON.stringify({ ...DOC, elements: Array.from({ length: MAX_ELEMENTS + 1 }, () => ({ depth: 0 })) }))).toMatch(/more than/);
  });

  it('keeps no target that a step does not take', () => {
    const scan = read({
      ...DOC,
      elements: [
        { depth: 0, target: '  ' },
        { depth: 0, target: {} },
        { depth: 0, target: { role: 'button', name: 7 } },
        { depth: 0, target: ['#a'] },
      ],
    });
    expect(scan.elements.map((e) => e.target)).toEqual([null, null, null, null]);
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
  const el = (over: Partial<ScanElement>): ScanElement => ({ index: 0, depth: 0, role: 'button', name: '', testid: null, target: '#x', ambiguous: null, ...over });

  it('are named from the test id, else the name, else the role, and never twice', () => {
    expect(suggestName(el({ testid: 'submit-btn', name: 'Sign in' }), new Set())).toBe('submit-btn');
    expect(suggestName(el({ name: 'Sign in now!' }), new Set())).toBe('sign-in-now');
    expect(suggestName(el({ name: '  ' }), new Set())).toBe('button');
    expect(suggestName(el({ name: '—', role: '' }), new Set())).toBe('target');
    expect(suggestName(el({ name: 'Sign in' }), new Set(['sign-in', 'sign-in-2']))).toBe('sign-in-3');
    expect(suggestName(el({ name: 'x'.repeat(60) }), new Set())).toHaveLength(40);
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

  it('join the targets of the module with the target of their element', () => {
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
    // an element without a target adds nothing
    expect(withPicked([], elements, new Map([[4, 'more']]))).toEqual([]);
  });
});
