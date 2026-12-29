import { describe, expect, it } from 'vitest';
import canonical from '../../../crates/testcase-core/src/canonical.rs?raw';
import catalogJson from '../../../crates/testcase-core/testing-sheet-steps.json';
import { EDITOR_DICTIONARIES } from './i18n-editor';
import { CASE_ENGINES, HEAD_FIELDS, belongs, caseEngines, headFieldsFor, linesValue, hostProblems, hostText, hostValue, limitValue, partProblems, LIMIT_PARTS, problemsOfField, sizeRows, sizesValue, splitRare, textOf, textValue, tmuxChoice, tmuxValue, flagChoice, flagValue } from './head';

describe('the further fields of the head of a case', () => {
  const names = (engine: string, doc: Record<string, unknown> | null = null): string[] => headFieldsFor(engine, doc).map((f) => f.name);

  it('are those of the engine of the case', () => {
    // extension, media, pick_dir and device need this machine's Chromium (or a phone): browser only
    expect(names('browser')).toEqual(['app', 'sizes', 'task', 'feature', 'judge', 'manual', 'notes', 'extension', 'chromium', 'native_host', 'media', 'touch', 'pick_dir', 'device', 'clipboard']);
    // the real clipboard belongs to every engine that runs steps
    expect(names('desktop')).toEqual(['app', 'attach', 'sizes', 'task', 'feature', 'judge', 'manual', 'notes', 'clipboard']);
    // a window that is open already belongs to desktop alone
    expect(names('webview')).toEqual(names('desktop').filter((n) => n !== 'attach'));
    expect(names('rpc')).toEqual(['app', 'sizes', 'task', 'feature', 'judge', 'manual', 'notes', 'minit', 'config', 'args', 'prompts', 'ui', 'fakes', 'clipboard', 'limits']);
    expect(names('manual')).toEqual(['task', 'feature', 'judge', 'manual', 'notes']);
    // pty is the child editor of rpc seen through a terminal: what starts it is its too, prompts and ui are rpc's alone
    expect(names('pty')).toEqual(['app', 'sizes', 'task', 'feature', 'judge', 'manual', 'notes', 'minit', 'config', 'args', 'fakes', 'clipboard', 'tmux']);
    // a field of another engine the file has shows, so that it can be taken out
    expect(names('manual', { app: 'demo', prompts: 'real' })).toEqual(['app', 'task', 'feature', 'judge', 'manual', 'notes', 'prompts']);
    const choice = (name: string) => HEAD_FIELDS.find((f) => f.name === name);
    expect(choice('device')).toMatchObject({ input: 'choice', values: ['android'] });
    expect(choice('clipboard')).toMatchObject({ input: 'choice', values: ['real'] });
    expect(choice('media')?.input).toBe('lines');
    const app = HEAD_FIELDS.find((f) => f.name === 'app');
    expect(app && belongs(app, 'browser')).toBe(true);
    expect(app && belongs(app, 'rpc')).toBe(true);
    expect(app && belongs(app, 'pty')).toBe(true);
    expect(app && belongs(app, 'manual')).toBe(false);
  });

  it('are all the fields the core writes, but for those named here', () => {
    // a field the core checks and the form does not have cannot be taken out of a case on the page
    const order = /CASE_ORDER: &\[&str\] = &\[([^\]]*)\]/.exec(canonical)?.[1] ?? '';
    const core = [...order.matchAll(/"(\w+)"/g)].map((m) => m[1] ?? '');
    expect(core.length).toBeGreaterThan(20);
    // the page has these elsewhere: the form of a new case, its title and engine, the table of steps
    const elsewhere = ['schema', 'kind', 'id', 'title', 'engine', 'steps'];
    const onlyInTheFile = ['requires', 'files', 'setup', 'live', 'perf'];
    expect([...HEAD_FIELDS.map((f) => f.name), ...elsewhere, ...onlyInTheFile].sort()).toEqual([...core].sort());
  });

  it('each have a label and a hint in every language', () => {
    for (const [lang, words] of Object.entries(EDITOR_DICTIONARIES)) {
      for (const f of HEAD_FIELDS) {
        if (f.input === 'sizes') continue; // a fieldset of its own, with the words of its numbers
        expect(words, `${lang}: ${f.name}`).toHaveProperty([`editor.head.field.${f.name}`]);
        expect(words, `${lang}: ${f.name}`).toHaveProperty([`hint.form.editor.head.${f.name}`]);
      }
    }
  });

  it('belong to the engines of the catalog, and the page knows every engine of the pinned one before a catalog is read', () => {
    // the catalog the engine writes (`testing call steps`), plus the person of a manual case the core adds
    for (const engine of [...catalogJson.engines, 'manual']) expect(CASE_ENGINES).toContain(engine);
    expect(caseEngines(null)).toBe(CASE_ENGINES);
    expect(caseEngines({ engines: [] })).toBe(CASE_ENGINES);
    expect(caseEngines({ engines: ['rpc', 'pty', 'manual'] })).toEqual(['rpc', 'pty', 'manual']);
  });

  it('take what is typed: an empty field goes, a list is one item per line', () => {
    expect(textValue('demo-hub')).toBe('demo-hub');
    expect(textValue('   ')).toBeUndefined();
    expect(linesValue('one\n\n  two  \r\nthree\n')).toEqual(['one', '  two  ', 'three']);
    expect(linesValue('\n \n')).toBeUndefined();
    expect(textOf(['a', 'b'])).toBe('a\nb');
    expect(textOf('x')).toBe('x');
    expect(textOf(undefined)).toBe('');
    // what is no text or list of texts shows as JSON, so nothing is hidden
    expect(textOf(7)).toBe('7');
    expect(textOf([1])).toBe('[1]');
  });

  it('take sizes as whole numbers from 1, and name a row that has none', () => {
    expect(sizeRows([{ rows: 720, cols: 1280 }, { rows: 'x' }, 3])).toEqual([
      { rows: '720', cols: '1280' },
      { rows: '"x"', cols: '' },
      { rows: '', cols: '' },
    ]);
    expect(sizeRows(undefined)).toEqual([]);
    expect(sizesValue([{ rows: '24', cols: ' 80 ' }])).toEqual({ value: [{ rows: 24, cols: 80 }], bad: [] });
    expect(sizesValue([{ rows: '24', cols: '80' }, { rows: '0', cols: '80' }, { rows: '2.5', cols: '1' }, { rows: '', cols: '1' }])).toEqual({
      value: [{ rows: 24, cols: 80 }],
      bad: [1, 2, 3],
    });
    // no row: the field goes
    expect(sizesValue([])).toEqual({ value: undefined, bad: [] });
  });

  it('fold the rare fields that are empty and have no problem, and show a filled or faulted one', () => {
    const p = (at: string) => ({ step: null, field: null, at, message: at });
    const names = (fs: { name: string }[]): string[] => fs.map((f) => f.name);
    const rare = ['extension', 'chromium', 'native_host', 'media', 'touch', 'pick_dir', 'device', 'clipboard'];
    expect(HEAD_FIELDS.filter((f) => f.rare).map((f) => f.name)).toEqual(expect.arrayContaining(rare));
    const fields = headFieldsFor('browser', null);
    const empty = splitRare(fields, {}, []);
    expect(names(empty.folded)).toEqual(rare);
    expect(names(empty.shown)).toEqual(['app', 'sizes', 'task', 'feature', 'judge', 'manual', 'notes']);
    // a value in the file or a problem of the core: shown
    const some = splitRare(fields, { media: ['camera'] }, [p('device'), p('steps[1].target')]);
    expect(names(some.folded)).toEqual(['extension', 'chromium', 'native_host', 'touch', 'pick_dir', 'clipboard']);
    expect(names(some.shown)).toContain('media');
    expect(names(some.shown)).toContain('device');
    // typed in while folded: stays folded, filled or not
    expect(names(splitRare(fields, { media: ['camera'] }, [], new Set(['media'])).folded)).toEqual(rare);
    // a field that is not rare is never folded
    expect(names(splitRare(fields, {}, []).folded)).not.toContain('app');
  });

  it('take a native host as its name and path: what else it has stays, and with nothing left it goes', () => {
    expect(HEAD_FIELDS.find((f) => f.name === 'native_host')).toMatchObject({ input: 'host', engines: ['browser'], rare: true });
    for (const words of Object.values(EDITOR_DICTIONARIES)) {
      for (const key of ['editor.head.host.name', 'editor.head.host.path', 'hint.form.editor.head.host.name', 'hint.form.editor.head.host.path']) expect(words).toHaveProperty([key]);
    }
    expect(hostValue(undefined, 'name', 'io.example')).toEqual({ name: 'io.example' });
    expect(hostValue({ name: 'io.example' }, 'path', 'host${exe}')).toEqual({ name: 'io.example', path: 'host${exe}' });
    expect(hostValue({ name: 'io.example', path: 'host' }, 'name', '')).toEqual({ path: 'host' });
    expect(hostValue({ path: 'host' }, 'path', '')).toBeUndefined();
    // its env is kept: the page has no field for it, and it is not dropped behind the person's back
    expect(hostValue({ name: 'a', env: { X: '1' } }, 'name', '')).toEqual({ env: { X: '1' } });
    // what is no object is typed over
    expect(hostValue('io.example', 'name', 'b')).toEqual({ name: 'b' });
    expect(hostText({ name: 'a', path: 7 }, 'name')).toBe('a');
    expect(hostText({ name: 'a', path: 7 }, 'path')).toBe('7');
    expect(hostText('io.example', 'name')).toBe('');
    // the core's problems at the part they name, the others at the whole
    const p = (at: string) => ({ step: null, field: at, at, message: at });
    const got = hostProblems([p('native_host'), p('native_host.name'), p('native_host.path'), p('native_host.env'), p('extension')], 'native_host');
    expect(got.name.map((x) => x.at)).toEqual(['native_host.name']);
    expect(got.path.map((x) => x.at)).toEqual(['native_host.path']);
    expect(got.whole.map((x) => x.at)).toEqual(['native_host', 'native_host.env']);
  });

  it('find the problems the core names at a field or below it', () => {
    const p = (field: string | null, at: string, step: number | null = null) => ({ step, field, at, message: at });
    const problems = [p('sizes', 'sizes'), p(null, 'sizes[1].rows'), p('app', 'app'), p('apps', 'apps'), p('target', 'steps[1].target', 1), p(null, 'judge')];
    expect(problemsOfField(problems, 'sizes').map((x) => x.at)).toEqual(['sizes', 'sizes[1].rows']);
    expect(problemsOfField(problems, 'app').map((x) => x.at)).toEqual(['app']);
    expect(problemsOfField(problems, 'judge').map((x) => x.at)).toEqual(['judge']);
    expect(problemsOfField(problems, 'target')).toEqual([]);
  });
});

describe('a switch of the head (touch)', () => {
  it('is on or not in the file, and shows what else a file has', () => {
    expect([undefined, true, false, 'yes', null].map(flagChoice)).toEqual(['', 'on', 'off', 'other', 'other']);
    expect(['', 'on', 'off', 'other'].map(flagValue)).toEqual([undefined, true, undefined, undefined]);
  });
});

describe('tmux around the terminal of a pty case', () => {
  it('is none, one that keeps the envelope off or on, or what the core marks', () => {
    expect([undefined, {}, { allow_passthrough: false }, { allow_passthrough: true }].map(tmuxChoice)).toEqual(['', 'off', 'off', 'on']);
    expect([true, [], null, { allow_passthrough: 'on' }, { x: 1 }].map(tmuxChoice)).toEqual(['other', 'other', 'other', 'other', 'other']);
    expect(['', 'off', 'on', 'other'].map(tmuxValue)).toEqual([undefined, { allow_passthrough: false }, { allow_passthrough: true }, undefined]);
  });
});

describe('the limits of the steps', () => {
  it('are offered for an rpc case, folded while empty, or wherever the file has them', () => {
    expect(headFieldsFor('rpc', null).map((f) => f.name)).toContain('limits');
    expect(headFieldsFor('browser', null).map((f) => f.name)).not.toContain('limits');
    expect(headFieldsFor('browser', { limits: {} }).map((f) => f.name)).toContain('limits');
    expect(HEAD_FIELDS.find((f) => f.name === 'limits')).toMatchObject({ input: 'limits', engines: ['rpc'], rare: true });
  });
  it('take a whole number as a number, other text as typed, and go when empty', () => {
    expect(limitValue(undefined, 'wait', '5000')).toEqual({ wait: 5000 });
    expect(limitValue({ wait: 5000 }, 'lua', ' 20 ')).toEqual({ wait: 5000, lua: 20 });
    expect(limitValue(undefined, 'wait', '1.5')).toEqual({ wait: '1.5' });
    expect(limitValue({ wait: 1, other: 2 }, 'wait', '')).toEqual({ other: 2 });
    expect(limitValue({ wait: 1 }, 'wait', '  ')).toBeUndefined();
  });
  it('mark a problem at its part, the rest at the whole', () => {
    const p = (at: string) => ({ step: null, field: at, at, message: 'x' }) as never;
    const got = partProblems([p('limits'), p('limits.wait'), p('limits.waits')], 'limits', LIMIT_PARTS);
    expect(got.wait.map((x) => x.at)).toEqual(['limits.wait']);
    expect(got.whole.map((x) => x.at)).toEqual(['limits', 'limits.waits']);
  });
});
