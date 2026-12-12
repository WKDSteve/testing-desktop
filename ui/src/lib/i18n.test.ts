import { describe, expect, it } from 'vitest';
import { DICTIONARIES, langOf, textsOf } from './i18n';
import { EDITOR_DICTIONARIES } from './i18n-editor';

describe('the words of the page', () => {
  for (const [name, dicts] of [['the page', DICTIONARIES], ['the editor', EDITOR_DICTIONARIES]] as const) {
    it(`has the same keys and the same placeholders in every language: ${name}`, () => {
      const en = dicts.en as Record<string, string>;
      const de = dicts.de as Record<string, string>;
      expect(Object.keys(de).sort()).toEqual(Object.keys(en).sort());
      const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      for (const key of Object.keys(en)) {
        expect(holes(de[key] ?? ''), key).toEqual(holes(en[key] ?? ''));
        expect((de[key] ?? '').trim(), key).not.toBe('');
      }
    });
  }

  it('keeps the words of the editor apart from the start of the page, and finds them once the editor is loaded', () => {
    const page = Object.keys(DICTIONARIES.en);
    const editor = Object.keys(EDITOR_DICTIONARIES.en);
    expect(editor.length).toBeGreaterThan(100);
    expect(editor.filter((k) => page.includes(k))).toEqual([]);
    // what the page shows before the chunk is there stays with the page
    expect(page).toEqual(expect.arrayContaining(['editor.heading', 'editor.intro', 'editor.open', 'editor.loading', 'editor.failed']));
    expect(editor.every((k) => k.startsWith('editor.') || k.startsWith('hint.form.editor.'))).toBe(true);
    // importing i18n-editor.ts (this test does) added them
    expect(textsOf('de')('editor.run.run')).toBe(EDITOR_DICTIONARIES.de['editor.run.run']);
    expect(textsOf('en')('editor.steps.caption', { n: 2 })).toBe('Steps (2)');
  });

  it('takes the words of the editor into the start of the page as a type only', () => {
    // a value import would put them into the start chunk again (the budget of ci.yml, job ui)
    const source = Object.values(import.meta.glob('./i18n.ts', { query: '?raw', import: 'default', eager: true }))[0] as string;
    const imports = [...source.matchAll(/^import .*i18n-editor.*$/gm)].map((m) => m[0]);
    expect(imports).toEqual(["import type { EditorKey } from './i18n-editor';"]);
  });

  it('names a rejected run as a workflow file GitHub refused, never as the runner guard', () => {
    // `rejected` of testing.nvim: GitHub did not take the workflow file. A job the guard refused is a `failure`.
    for (const lang of ['en', 'de'] as const) {
      for (const key of ['mobile.rerun.rejected', 'tip.ci.rejected'] as const) {
        const text = (DICTIONARIES[lang] as Record<string, string>)[key] ?? '';
        expect(text, `${lang} ${key}`).toMatch(/workflow/i);
        expect(text, `${lang} ${key}`).not.toMatch(/guard|testing ci release/i);
      }
    }
  });

  it('follows the browser and fills the placeholders', () => {
    expect(langOf(['de-AT', 'en'])).toBe('de');
    expect(langOf(['fr'])).toBe('en');
    expect(textsOf('en')('local.failed', { n: 3 })).toBe('3 failed');
  });
});
