import { describe, expect, it } from 'vitest';
import catalogJson from '../../../crates/testcase-core/testing-sheet-steps.json';
import { EDITOR_DICTIONARIES } from './i18n-editor';
import { CASE_ENGINES, HEAD_FIELDS, belongs, caseEngines, headFieldsFor, linesValue, problemsOfField, sizeRows, sizesValue, splitRare, textOf, textValue } from './head';

describe('the further fields of the head of a case', () => {
  const names = (engine: string, doc: Record<string, unknown> | null = null): string[] => headFieldsFor(engine, doc).map((f) => f.name);

  it('are those of the engine of the case', () => {
    // extension, media, pick_dir and device need this machine's Chromium (or a phone): browser only
    expect(names('browser')).toEqual(['app', 'sizes', 'task', 'feature', 'judge', 'manual', 'notes', 'extension', 'media', 'pick_dir', 'device', 'clipboard']);
    // the real clipboard belongs to every engine that runs steps
    expect(names('desktop')).toEqual(['app', 'sizes', 'task', 'feature', 'judge', 'manual', 'notes', 'clipboard']);
    expect(names('webview')).toEqual(names('desktop'));
    expect(names('rpc')).toEqual(['sizes', 'task', 'feature', 'judge', 'manual', 'notes', 'minit', 'config', 'args', 'prompts', 'ui', 'fakes', 'clipboard']);
    expect(names('manual')).toEqual(['task', 'feature', 'judge', 'manual', 'notes']);
    // pty is the child editor of rpc seen through a terminal: what starts it is its too, prompts and ui are rpc's alone
    expect(names('pty')).toEqual(['sizes', 'task', 'feature', 'judge', 'manual', 'notes', 'minit', 'config', 'args', 'fakes', 'clipboard']);
    // a field of another engine the file has shows, so that it can be taken out
    expect(names('manual', { app: 'demo', prompts: 'real' })).toEqual(['app', 'task', 'feature', 'judge', 'manual', 'notes', 'prompts']);
    const choice = (name: string) => HEAD_FIELDS.find((f) => f.name === name);
    expect(choice('device')).toMatchObject({ input: 'choice', values: ['android'] });
    expect(choice('clipboard')).toMatchObject({ input: 'choice', values: ['real'] });
    expect(choice('media')?.input).toBe('lines');
    const app = HEAD_FIELDS.find((f) => f.name === 'app');
    expect(app && belongs(app, 'browser')).toBe(true);
    expect(app && belongs(app, 'rpc')).toBe(false);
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
    const rare = ['extension', 'media', 'pick_dir', 'device', 'clipboard'];
    expect(HEAD_FIELDS.filter((f) => f.rare).map((f) => f.name)).toEqual(expect.arrayContaining(rare));
    const fields = headFieldsFor('browser', null);
    const empty = splitRare(fields, {}, []);
    expect(names(empty.folded)).toEqual(rare);
    expect(names(empty.shown)).toEqual(['app', 'sizes', 'task', 'feature', 'judge', 'manual', 'notes']);
    // a value in the file or a problem of the core: shown
    const some = splitRare(fields, { media: ['camera'] }, [p('device'), p('steps[1].target')]);
    expect(names(some.folded)).toEqual(['extension', 'pick_dir', 'clipboard']);
    expect(names(some.shown)).toContain('media');
    expect(names(some.shown)).toContain('device');
    // typed in while folded: stays folded, filled or not
    expect(names(splitRare(fields, { media: ['camera'] }, [], new Set(['media'])).folded)).toEqual(rare);
    // a field that is not rare is never folded
    expect(names(splitRare(fields, {}, []).folded)).not.toContain('app');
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
