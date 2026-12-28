import { describe, expect, it } from 'vitest';
import { actionOf, catalogFrom, inputOf, insertKept, keptBefore, moreFields, newStep, parseText, problemsAt, specOf, takesKept, takesModule, targetsOf, textOf, useOf, withAction, withField, type FieldSpec } from './steps';

const f = (name: string, type: string, extra: Partial<FieldSpec> = {}): FieldSpec => ({ name, type, summary: null, required: false, min: null, max: null, values: [], ...extra });

/** A part of the catalog of a browser case, as `cases/catalog?engine=browser` answers it. */
const BROWSER = catalogFrom({
  engine: 'browser',
  engines: ['rpc', 'browser', 'webview', 'desktop', 'manual'],
  steps: [
    { action: 'wait', fields: [f('wait', 'js_or_target', { required: true }), f('timeout', 'ms'), f('note', 'string')] },
    { action: 'expect', fields: [f('expect', 'js', { required: true }), f('note', 'string')] },
    { action: 'open', fields: [f('open', 'string', { required: true }), f('note', 'string')] },
    { action: 'click', fields: [f('click', 'target', { required: true }), f('note', 'string')] },
    { action: 'fill', fields: [f('fill', 'target', { required: true }), f('value', 'string', { required: true }), f('note', 'string')] },
    { action: 'blur', fields: [f('blur', 'true', { required: true }), f('note', 'string')] },
    { action: 'scheme', fields: [f('scheme', 'enum', { required: true, values: ['light', 'dark'] }), f('note', 'string')] },
    { action: 'measure', fields: [f('measure', 'js', { required: true }), f('name', 'string', { required: true }), f('runs', 'integer'), f('max', 'number'), f('note', 'string')] },
    { action: 'drag', fields: [f('drag', 'table', { required: true }), f('note', 'string')] },
  ],
});

describe('the catalog of an engine', () => {
  it('is read from the answer of the hub', () => {
    expect(BROWSER?.engine).toBe('browser');
    expect(BROWSER?.steps.map((s) => s.action)).toContain('fill');
    expect(catalogFrom({ steps: [] })).toBeNull();
    expect(catalogFrom(null)).toBeNull();
  });

  it('gives each type of field its input', () => {
    expect(inputOf(f('timeout', 'ms'))).toBe('integer');
    expect(inputOf(f('max', 'number'))).toBe('number');
    expect(inputOf(f('cursor', 'boolean'))).toBe('boolean');
    expect(inputOf(f('blur', 'true'))).toBe('true');
    expect(inputOf(f('scheme', 'enum'))).toBe('enum');
    expect(inputOf(f('masks', 'table'))).toBe('json');
    // the fields of a `call` step: a text typed there is no value (`"x"` is)
    for (const type of ['call_target', 'json', 'json_list']) expect(inputOf(f('call', type))).toBe('json');
    expect(parseText(f('returns', 'json'), 'x')).toEqual({ ok: false, problem: 'json' });
    expect(parseText(f('returns', 'json'), '"x"')).toEqual({ ok: true, value: 'x' });
    expect(inputOf(f('click', 'target'))).toBe('target');
    expect(inputOf(f('expect', 'js'))).toBe('text');
    expect(takesModule(f('click', 'target'))).toBe(true);
    expect(takesModule(f('wait', 'js_or_target'))).toBe(true);
    expect(takesModule(f('frame', 'selector_or_false'))).toBe(false);
    expect(takesModule(f('expect', 'js'))).toBe(false);
  });
});

describe('a value a step keeps', () => {
  const steps = [{ keep: 'x', as: 'order' }, { click: '#go' }, 'no step', { keep: 'y', as: 'total' }, { keep: 'z', as: 'order' }, { keep: 'w', as: '' }];

  it('is offered to the steps after it, each name once', () => {
    expect(keptBefore(steps, 0)).toEqual([]);
    expect(keptBefore(steps, 1)).toEqual(['order']);
    expect(keptBefore(steps, 6)).toEqual(['order', 'total']);
  });

  it('goes into the fields the engine fills in: no note, no name, no number, no choice', () => {
    for (const field of [f('click', 'target'), f('expect', 'js'), f('value', 'string'), f('drag', 'table')]) expect(takesKept(field)).toBe(true);
    for (const field of [f('note', 'string'), f('as', 'var'), f('model', 'string'), f('timeout', 'ms'), f('scheme', 'enum'), f('blur', 'true')]) expect(takesKept(field)).toBe(false);
  });

  it('is put at the caret, over what is selected', () => {
    expect(insertKept('No. !', 4, 4, 'n')).toEqual({ text: 'No. ${n}!', caret: 8 });
    expect(insertKept('No. 4711', 4, 8, 'n')).toEqual({ text: 'No. ${n}', caret: 8 });
    expect(insertKept('', 0, 0, 'n')).toEqual({ text: '${n}', caret: 4 });
  });
});

describe('typing a value', () => {
  it('turns text into the value of its field, or says why it is none', () => {
    expect(parseText(f('timeout', 'ms'), '2000')).toEqual({ ok: true, value: 2000 });
    expect(parseText(f('timeout', 'ms'), '2.5')).toEqual({ ok: false, problem: 'integer' });
    expect(parseText(f('max', 'number'), '2.5')).toEqual({ ok: true, value: 2.5 });
    expect(parseText(f('max', 'number'), 'fast')).toEqual({ ok: false, problem: 'number' });
    expect(parseText(f('max', 'number'), ' ')).toEqual({ ok: true, value: undefined });
    expect(parseText(f('masks', 'table'), '[{"row":1}]')).toEqual({ ok: true, value: [{ row: 1 }] });
    expect(parseText(f('masks', 'table'), '[{row}]')).toEqual({ ok: false, problem: 'json' });
    expect(parseText(f('click', 'target'), '#go')).toEqual({ ok: true, value: '#go' });
    expect(parseText(f('click', 'target'), '{"role":"button","name":"OK"}')).toEqual({ ok: true, value: { role: 'button', name: 'OK' } });
    expect(parseText(f('click', 'target'), '{"role":')).toEqual({ ok: false, problem: 'json' });
    expect(parseText(f('frame', 'selector_or_false'), 'false')).toEqual({ ok: true, value: false });
    expect(parseText(f('expect', 'js'), '')).toEqual({ ok: true, value: '' });
  });

  it('shows a value as the text of its input', () => {
    expect(textOf(f('timeout', 'ms'), 2000)).toBe('2000');
    expect(textOf(f('click', 'target'), { role: 'button', name: 'OK' })).toBe('{"role":"button","name":"OK"}');
    expect(textOf(f('click', 'target'), '#go')).toBe('#go');
    expect(textOf(f('masks', 'table'), [{ row: 1 }])).toBe('[{"row":1}]');
    expect(textOf(f('frame', 'selector_or_false'), false)).toBe('false');
    expect(textOf(f('note', 'string'), undefined)).toBe('');
  });

  it('knows a target of a module from anything else', () => {
    expect(useOf({ module: 'login', target: 'user' })).toEqual({ module: 'login', target: 'user' });
    expect(useOf({ module: 'login', target: 'user', x: 1 })).toBeNull();
    expect(useOf({ role: 'button', name: 'OK' })).toBeNull();
    expect(useOf('#go')).toBeNull();
  });
});

describe('a step of the table', () => {
  it('has the action the core reads: the first action of the catalog among its fields', () => {
    expect(actionOf({ fill: '#u', value: 'x', note: 'n' }, BROWSER)).toBe('fill');
    expect(actionOf({ note: 'n', click: '#a' }, BROWSER)).toBe('click');
    expect(actionOf({ nope: 1 }, BROWSER)).toBe('nope');
    expect(moreFields(specOf(BROWSER, 'measure')).map((x) => x.name)).toEqual(['name', 'runs', 'max']);
    expect(moreFields(specOf(BROWSER, 'fill'))).toEqual([]);
  });

  it('keeps what the new action takes when the action changes', () => {
    // a target stays a target, the note stays
    expect(withAction({ click: '#a', note: 'n' }, 'click', 'fill', BROWSER)).toEqual({ fill: '#a', note: 'n' });
    // a target of a module goes where a target or an expression of the page is taken
    expect(withAction({ click: { module: 'm', target: 't' } }, 'click', 'wait', BROWSER)).toEqual({ wait: { module: 'm', target: 't' } });
    // an expression is no target
    expect(withAction({ expect: 'x', note: 'n' }, 'expect', 'click', BROWSER)).toEqual({ click: '', note: 'n' });
    // a field the new action does not have goes
    expect(withAction({ fill: '#a', value: 'v' }, 'fill', 'click', BROWSER)).toEqual({ click: '#a' });
    expect(newStep('blur', BROWSER)).toEqual({ blur: true });
    expect(newStep('open', BROWSER)).toEqual({ open: '' });
  });

  it('sets and takes out a field', () => {
    expect(withField({ wait: 'x' }, 'timeout', 500)).toEqual({ wait: 'x', timeout: 500 });
    expect(withField({ wait: 'x', timeout: 500 }, 'timeout', undefined)).toEqual({ wait: 'x' });
  });

  it('finds the problems of a cell', () => {
    const ps = [
      { step: 2, field: 'click', message: 'a' },
      { step: 2, field: null, message: 'b' },
      { step: 3, field: 'click', message: 'c' },
    ];
    expect(problemsAt(ps, 2, 'click').map((p) => p.message)).toEqual(['a']);
    expect(problemsAt(ps, 2, null).map((p) => p.message)).toEqual(['b']);
  });

  it('lists the targets of a module by name', () => {
    expect(targetsOf({ targets: { user: '#u', a: { text: 'A' } } })).toEqual([
      ['a', { text: 'A' }],
      ['user', '#u'],
    ]);
    expect(targetsOf(null)).toEqual([]);
  });
});
