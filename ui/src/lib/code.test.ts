import { describe, expect, it } from 'vitest';
import example from '../../../crates/testing-hub/tests/fixtures/targets/example.json';
import { caseOf, codeFrom, codeTree, countNodes, signature, specState, type CodeList, type CodeNode, type CodeView } from './code';
import { treeKey, visibleNodes } from './editor';

// The document of the engine as the hub passes it on (src/targets.rs): the last result of a spec stands beside its file.
const answer = {
  status: 'ok',
  omitted: 0,
  targets: example.targets.map((t) => ({ ...t, specs: t.specs.map((s) => ({ file: s.file, status: s.last.status, stale: s.last.stale })) })),
};
const { targets } = codeFrom(answer) as CodeList;
const view = (over: Partial<CodeView> = {}): CodeView => ({ as: 'classes', internal: false, filter: '', ...over });
const names = (nodes: readonly CodeNode[]): unknown[] => nodes.map((n) => (n.children.length > 0 ? [n.label, names(n.children)] : n.label));

describe('the code of a repository', () => {
  it('shows the classes with their functions, then the functions of the module', () => {
    expect(names(codeTree(targets, view()))).toEqual([
      ['app.math', [['M.timer', ['start', 'stop']], 'M.add', 'M.timer']],
      ['app.stack', [['App.Stack', ['Stack.new', 'Stack:pop']]]],
    ]);
  });

  it('as tables a class is gone and its functions stand in the module', () => {
    expect(names(codeTree(targets, view({ as: 'tables' })))).toEqual([
      ['app.math', ['M.add', 'M.timer']],
      ['app.stack', ['Stack.new', 'Stack:pop']],
    ]);
  });

  it('hides what no other module can call until it is asked for, and never a function of a class', () => {
    expect(names(codeTree(targets, view({ internal: true })))[0]).toEqual(['app.math', [['M.timer', ['start', 'stop']], 'M.add', 'helper', 'M.timer']]);
    const hidden = targets.map((t) => ({ ...t, public: false }));
    expect(names(codeTree(hidden, view({ as: 'tables' })))).toEqual([['app.stack', ['Stack.new', 'Stack:pop']]]);
  });

  it('filters by module, class and function; a class found by its name keeps all of its functions', () => {
    expect(names(codeTree(targets, view({ filter: 'POP' })))).toEqual([['app.stack', [['App.Stack', ['Stack:pop']]]]]);
    expect(names(codeTree(targets, view({ filter: 'app.stack' })))).toEqual([['app.stack', [['App.Stack', ['Stack.new', 'Stack:pop']]]]]);
    expect(codeTree(targets, view({ filter: 'nowhere' }))).toEqual([]);
  });

  it('a module table with an annotation is no class', () => {
    const plain = targets.map((t) => (t.kind === 'class' ? { ...t, role: 'module' as const } : t));
    expect(names(codeTree(plain, view()))).toEqual(names(codeTree(plain, view({ as: 'tables' }))));
    expect(names(codeTree(plain, view()))[0]).toEqual(['app.math', ['M.add', 'M.timer']]);
  });

  it('words a function with its parameters, and what its specs say', () => {
    const all = codeTree(targets, view());
    const [timer, add] = all[0]!.children;
    expect(signature(add!)).toBe('M.add(a: number, b?: number)');
    expect(signature(timer!.children[0]!)).toBe('start(ms)');
    expect(signature(timer!)).toBe('M.timer');
    expect(countNodes(all)).toBe(8);
    const state = (id: string) => specState(targets.find((t) => t.id === id)!);
    expect([state('app.math#M.add'), state('app.math#helper'), state('app.stack#Stack:pop')]).toEqual(['named', 'none', 'red']);
  });

  it('is walked with the keys of the tree of the editor', () => {
    const tree = codeTree(targets, view());
    const open = (key: string): boolean => key === 'module:app.math';
    const shown = visibleNodes(tree, open);
    expect(shown.map((v) => [v.node.label, v.level])).toEqual([['app.math', 1], ['M.timer', 2], ['M.add', 2], ['M.timer', 2], ['app.stack', 1]]);
    expect(treeKey(shown, 'module:app.math', 'ArrowRight', open)).toEqual({ focus: 'app.math#M.timer:20' });
    expect(treeKey(shown, 'app.math#M.add', 'ArrowLeft', open)).toEqual({ focus: 'module:app.math' });
  });

  it('takes the word of the hub when there is no list, and nothing it does not know', () => {
    expect(codeFrom({ status: 'reading' })).toBe('reading');
    expect(codeFrom({ status: 'no_code', targets: null })).toBe('no_code');
    expect(codeFrom({ status: 'something new' })).toBe('failed');
    expect(codeFrom(null)).toBe('failed');
    const twice = codeFrom({ ...answer, targets: [answer.targets[0], answer.targets[0], { id: 'x' }] }) as CodeList;
    expect(twice.targets).toHaveLength(1);
  });

  it('starts a test case that calls a function, with placeholders for what the annotations name', () => {
    const at = (id: string, over: object = {}): CodeNode => {
      const target = { ...targets.find((t) => t.id === id)!, ...over };
      return { key: id, kind: target.kind, label: target.name, target, children: [] };
    };
    expect(caseOf(at('app.math#M.add'), [])).toEqual({
      id: 'app-math-add',
      title: 'app.math: add',
      steps: [{ call: { require: 'app.math', fn: 'add' }, args: [0], note: 'M.add(a: number, b?: number)' }],
    });
    expect(caseOf(at('app.math#M.add'), ['App-Math-Add', 'app-math-add-2'])?.id).toBe('app-math-add-3');
    const typed = (...params: [string, string | null][]) => caseOf(at('app.math#M.add', { params: params.map(([name, type]) => ({ name, type, optional: false })) }), [])!.steps[0]!['args'];
    expect(typed(['a', 'string'], ['b', 'table'], ['c', null], ['d', 'number'])).toEqual(['', {}]);
    expect(typed(['a', 'constructor'])).toBeUndefined();
    expect(caseOf(at('app.math#M.add', { name: 'M.sub.add' }), [])?.steps[0]!['call']).toEqual({ require: 'app.math', fn: 'sub.add' });
    // what a case cannot call: a method, an internal function, a class, a function of an object that is no target
    expect([at('app.stack#Stack:pop'), at('app.math#helper'), at('app.stack#App.Stack')].map((n) => caseOf(n, []))).toEqual([null, null, null]);
  });
});
