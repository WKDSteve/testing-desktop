import { describe, expect, it } from 'vitest';
import { moduleActions, moduleOf, stepForSlot, stepsForModule, tableRows } from './modules';
import { catalogFrom, type FieldSpec } from './steps';

const f = (name: string, type: string, required = false): FieldSpec => ({ name, type, summary: null, required, min: null, max: null, values: [] });

const BROWSER = catalogFrom({
  engine: 'browser',
  engines: ['browser'],
  steps: [
    { action: 'wait', fields: [f('wait', 'js_or_target', true), f('timeout', 'ms'), f('note', 'string')] },
    { action: 'expect', fields: [f('expect', 'js', true), f('note', 'string')] },
    { action: 'open', fields: [f('open', 'string', true)] },
    { action: 'click', fields: [f('click', 'target', true), f('note', 'string')] },
    { action: 'fill', fields: [f('fill', 'target', true), f('value', 'string', true), f('note', 'string')] },
  ],
});

const use = (module: string, target: string) => ({ module, target });

describe('a module in a test case', () => {
  const steps = [
    { open: 'http://x' },
    { fill: use('login', 'user'), value: 'ada' },
    { click: use('login', 'submit') },
    { expect: 'true' },
    { wait: use('login', 'welcome') },
    { click: use('gone', 'x') },
  ];
  const targets = { login: ['password', 'submit', 'user', 'welcome'] };

  it('is one step under a head, with the targets no step uses as rows to give an action', () => {
    expect(tableRows(steps, BROWSER, targets)).toEqual([
      { kind: 'step', index: 0, module: null },
      { kind: 'head', module: 'login', known: true },
      { kind: 'step', index: 1, module: 'login' },
      { kind: 'step', index: 2, module: 'login' },
      { kind: 'slot', module: 'login', target: 'password', at: 3 },
      { kind: 'slot', module: 'login', target: 'welcome', at: 3 },
      { kind: 'step', index: 3, module: null },
      // a second run of the same module is a module step of its own
      { kind: 'head', module: 'login', known: true },
      { kind: 'step', index: 4, module: 'login' },
      { kind: 'slot', module: 'login', target: 'password', at: 5 },
      { kind: 'slot', module: 'login', target: 'submit', at: 5 },
      { kind: 'slot', module: 'login', target: 'user', at: 5 },
      // a module that is not there: its steps, no rows of targets; the core marks them
      { kind: 'head', module: 'gone', known: false },
      { kind: 'step', index: 5, module: 'gone' },
    ]);
  });

  it('shows the targets the module has now: one added is a new row, one taken away no longer is', () => {
    const now = { login: ['password', 'remember', 'submit', 'user'] };
    const rows = tableRows(steps.slice(0, 3), BROWSER, now);
    expect(rows.filter((r) => r.kind === 'slot').map((r) => (r.kind === 'slot' ? r.target : ''))).toEqual(['password', 'remember']);
  });

  it('starts a dropped module with one step on its first target, the rest as rows', () => {
    expect(moduleActions(BROWSER)).toEqual(['wait', 'click', 'fill']);
    expect(stepsForModule('login', ['password', 'user'], BROWSER)).toEqual([{ wait: use('login', 'password') }]);
    expect(stepsForModule('login', [], BROWSER)).toEqual([]);
    expect(stepsForModule('login', ['a'], null)).toEqual([]);
    const rows = tableRows(stepsForModule('login', ['password', 'user'], BROWSER), BROWSER, { login: ['password', 'user'] });
    expect(rows.map((r) => r.kind)).toEqual(['head', 'step', 'slot']);
  });

  it('gives a row its step: the action on the target, a required value empty for the core to name', () => {
    expect(stepForSlot('click', 'login', 'submit', BROWSER)).toEqual({ click: use('login', 'submit') });
    expect(stepForSlot('fill', 'login', 'user', BROWSER)).toEqual({ fill: use('login', 'user'), value: '' });
    expect(moduleOf({ fill: use('login', 'user'), value: 'x' }, BROWSER)).toEqual(use('login', 'user'));
    expect(moduleOf({ fill: '#user', value: 'x' }, BROWSER)).toBeNull();
  });
});

describe('a step that is no object', () => {
  it('has no action and no module, so the rows of the table do not break on it', () => {
    const odd = ['open x', null, [1], { open: 'http://x' }] as unknown as Record<string, unknown>[];
    for (const catalog of [BROWSER, null]) {
      expect(tableRows(odd, catalog, {}).map((r) => r.kind)).toEqual(['step', 'step', 'step', 'step']);
      expect(moduleOf(odd[1]!, catalog)).toBeNull();
    }
  });
});
