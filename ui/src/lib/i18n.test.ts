import { describe, expect, it } from 'vitest';
import { DICTIONARIES, langOf, textsOf } from './i18n';
import { COMMITS_DICTIONARIES } from './i18n-commits';
import { EDITOR_DICTIONARIES } from './i18n-editor';
import { MACHINES_DICTIONARIES } from './i18n-machines';
import { CODE_DICTIONARIES } from './i18n-code';
import { SHELL_DICTIONARIES } from './i18n-shell';
import { USAGE_DICTIONARIES } from './i18n-usage';
import { VERSIONS_DICTIONARIES } from './i18n-versions';
import { MOBILE_DICTIONARIES } from './i18n-mobile';
import { WEB_DICTIONARIES } from './i18n-web';

describe('the words of the page', () => {
  it('names the button of a waiting row with the words it shows, so it can be called by them', () => {
    for (const lang of ['en', 'de'] as const) {
      const words = DICTIONARIES[lang] as Record<string, string>;
      const seen = (words['waits.open'] ?? '').replace(/\u2026$/, '');
      expect(seen).not.toBe('');
      expect((words['waits.open_for'] ?? '').startsWith(seen), lang).toBe(true);
    }
  });

  const all = [
    ['the page', DICTIONARIES],
    ['the commits', COMMITS_DICTIONARIES],
    ['the editor', EDITOR_DICTIONARIES],
    ['the machines', MACHINES_DICTIONARIES],
    ['the code of a repository', CODE_DICTIONARIES],
    ['the functions that ran', USAGE_DICTIONARIES],
    ['the frame', SHELL_DICTIONARIES],
    ['the versions', VERSIONS_DICTIONARIES],
    ['the web variant', WEB_DICTIONARIES],
    ['the phone', MOBILE_DICTIONARIES],
  ] as const;
  for (const [name, dicts] of all) {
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

  it('keeps the words of what ran on the machines apart from the start of the page', () => {
    const page = Object.keys(DICTIONARIES.en);
    const own = Object.keys(MACHINES_DICTIONARIES.en);
    expect(own.length).toBeGreaterThan(50);
    expect(own.filter((k) => page.includes(k))).toEqual([]);
    expect(textsOf('de')('machines.free')).toBe(MACHINES_DICTIONARIES.de['machines.free']);
  });

  it('keeps the words of the web variant and of the phone out of the page of the hub', () => {
    const page = Object.keys(DICTIONARIES.en);
    for (const [dicts, prefixes] of [
      [WEB_DICTIONARIES, ['web.', 'replay.']],
      [MOBILE_DICTIONARIES, ['mobile.', 'hint.form.mobile.']],
    ] as const) {
      const own = Object.keys(dicts.en);
      expect(own.length).toBeGreaterThan(50);
      expect(own.filter((k) => page.includes(k))).toEqual([]);
      expect(own.filter((k) => !prefixes.some((p) => k.startsWith(p)))).toEqual([]);
      // a new word of these belongs into their file, not into i18n.ts
      expect(page.filter((k) => prefixes.some((p) => k.startsWith(p)))).toEqual([]);
    }
    expect(textsOf('de')('web.other_folder')).toBe(WEB_DICTIONARIES.de['web.other_folder']);
    expect(textsOf('en')('mobile.back')).toBe(MOBILE_DICTIONARIES.en['mobile.back']);
  });

  it('takes the words of the web variant and of the phone in where they are said, and nowhere else', () => {
    // one import below views/ or lib/ would bring them back to the page of the hub
    const sources = import.meta.glob(['../**/*.ts', '../**/*.svelte', '!../**/*.test.ts', '!./i18n.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const users = (file: string) => Object.keys(sources).filter((path) => (sources[path] ?? '').includes(`/${file}'`)).sort();
    expect(users('i18n-shell')).toEqual(['../views/Frame.svelte']);
    expect(users('i18n-web')).toEqual(['../web/WebPage.svelte']);
    expect(users('i18n-mobile')).toEqual(['../mobile/MobilePage.svelte', '../mobile/said.ts', '../mobile/update.svelte.ts']);
  });

  it('takes the words of the others into the start of the page as types only', () => {
    // a value import would put them into the start chunk again (the budget of ci.yml, job ui)
    const source = Object.values(import.meta.glob('./i18n.ts', { query: '?raw', import: 'default', eager: true }))[0] as string;
    const imports = [...source.matchAll(/^import .*i18n-\w+.*$/gm)].map((m) => m[0]);
    expect(imports).toEqual([
      "import type { CommitsKey } from './i18n-commits';",
      "import type { EditorKey } from './i18n-editor';",
      "import type { MachinesKey } from './i18n-machines';",
      "import type { MobileKey } from './i18n-mobile';",
      "import type { CodeKey } from './i18n-code';",
      "import type { ShellWord } from './i18n-shell';",
      "import type { UsageKey } from './i18n-usage';",
      "import type { VersionsKey } from './i18n-versions';",
      "import type { WebKey } from './i18n-web';",
    ]);
  });

  it('names a rejected run as a workflow file GitHub refused, never as the runner guard', () => {
    // `rejected` of testing.nvim: GitHub did not take the workflow file. A job the guard refused is a `failure`.
    for (const lang of ['en', 'de'] as const) {
      for (const key of ['mobile.rerun.rejected', 'tip.ci.rejected'] as const) {
        const text = textsOf(lang)(key);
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
