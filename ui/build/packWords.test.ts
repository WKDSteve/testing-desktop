// The build step of the dictionaries: what a real, minified build of each dictionary file holds is, key by key and in
// both languages, the text of the source; and a file that is not in the expected form fails the build.

import { fileURLToPath } from 'node:url';
import { build, parseAst } from 'vite';
import { describe, expect, it } from 'vitest';
import { DICTIONARIES } from '../src/lib/i18n';
import { EDITOR_DICTIONARIES } from '../src/lib/i18n-editor';
import { packWords, packWordsPlugin } from './packWords';

const FILES = ['src/lib/i18n.ts', 'src/lib/i18n-editor.ts'];

/** The module a minified library build of `entry` gives, built with the step as the page's build has it. */
async function built(entry: string): Promise<{ code: string; module: Record<string, unknown> }> {
  const out = await build({
    configFile: false,
    logLevel: 'silent',
    root: fileURLToPath(new URL('..', import.meta.url)),
    plugins: [packWordsPlugin(FILES.slice(0, entry.endsWith('i18n.ts') ? 1 : 2), parseAst)],
    build: {
      write: false,
      minify: true,
      target: 'es2022',
      lib: { entry, formats: ['es'], fileName: 'words' },
    },
  });
  const chunks = (Array.isArray(out) ? out : [out]).flatMap((one) => ('output' in one ? one.output : []));
  const code = chunks.find((chunk) => chunk.type === 'chunk')?.code ?? '';
  const url = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  return { code, module: (await import(/* @vite-ignore */ url)) as Record<string, unknown> };
}

/** How often `text` is in `code`. */
const count = (code: string, text: string): number => code.split(text).length - 1;

describe('the dictionaries of a build', () => {
  it('hold, for every key and both languages, the text of the source (the start of the page)', async () => {
    const { code, module } = await built('src/lib/i18n.ts');
    const packed = module['DICTIONARIES'] as typeof DICTIONARIES;
    expect(Object.keys(packed.en)).toEqual(Object.keys(DICTIONARIES.en));
    expect(Object.keys(packed.de)).toEqual(Object.keys(DICTIONARIES.en));
    for (const key of Object.keys(DICTIONARIES.en) as (keyof typeof DICTIONARIES.en)[]) {
      expect(packed.en[key], `en ${key}`).toBe(DICTIONARIES.en[key]);
      expect(packed.de[key], `de ${key}`).toBe(DICTIONARIES.de[key]);
    }
    // the point of the step: no key is written out, only what it does not share with the one before it
    expect(count(code, 'phase.needs_pairing')).toBeLessThanOrEqual(1);
    expect(count(code, 'machines.status.unsupported')).toBeLessThanOrEqual(1);
    expect(code.length).toBeLessThan(JSON.stringify(DICTIONARIES).length - Object.keys(DICTIONARIES.en).join('').length);
  }, 60_000);

  it('hold them for the dictionary of the editor too', async () => {
    const { code, module } = await built('src/lib/i18n-editor.ts');
    const packed = module['EDITOR_DICTIONARIES'] as typeof EDITOR_DICTIONARIES;
    expect(Object.keys(packed.de)).toEqual(Object.keys(EDITOR_DICTIONARIES.en));
    for (const key of Object.keys(EDITOR_DICTIONARIES.en) as (keyof typeof EDITOR_DICTIONARIES.en)[]) {
      expect(packed.en[key], `en ${key}`).toBe(EDITOR_DICTIONARIES.en[key]);
      expect(packed.de[key], `de ${key}`).toBe(EDITOR_DICTIONARIES.de[key]);
    }
    expect(count(code, 'editor.field.bad.json')).toBeLessThanOrEqual(1);
  }, 60_000);

  it('fails when a dictionary file is not part of the build', async () => {
    await expect(
      build({
        configFile: false,
        logLevel: 'silent',
        root: fileURLToPath(new URL('..', import.meta.url)),
        plugins: [packWordsPlugin(['src/lib/i18n.ts', 'src/lib/gone.ts'], parseAst)],
        build: { write: false, lib: { entry: 'src/lib/i18n.ts', formats: ['es'], fileName: 'words' } },
      }),
    ).rejects.toThrow(/not part of this build: src\/lib\/gone\.ts/);
  }, 60_000);
});

describe('packWords', () => {
  const pack = (code: string): string => packWords(code, 'words.ts', parseAst);
  /** What the packed code leaves in `en` and `de`. */
  const run = (code: string): { en: Record<string, string>; de: Record<string, string> } =>
    new Function(`${pack(code)}; return { en, de };`)() as { en: Record<string, string>; de: Record<string, string> };

  it('keeps every text with its key, whatever the order of the second language and whatever the text holds', () => {
    const tables = run(
      `const en = { 'a.one': 'One', 'b.two': 'Two "quoted"', 'c.three': 'Line\\nbreak \\\\ \`tick\` \${x}' };\n` +
        `const de = { 'c.three': 'Drei \\u2026 \\'x\\'', 'a.one': 'Eins', 'b.two': 'Zwei\\t{n}' };`,
    );
    expect(tables.en).toEqual({ 'a.one': 'One', 'b.two': 'Two "quoted"', 'c.three': 'Line\nbreak \\ `tick` ${x}' });
    expect(tables.de).toEqual({ 'a.one': 'Eins', 'b.two': 'Zwei\t{n}', 'c.three': "Drei \u2026 'x'" });
    expect(Object.keys(tables.de)).toEqual(['a.one', 'b.two', 'c.three']);
  });

  it('writes the keys of the second language no second time', () => {
    const code = pack(`const en = { 'only.once': 'A' };\nconst de = { 'only.once': 'B' };`);
    expect(count(code, 'only.once')).toBe(1);
  });

  it('writes of a key only what it does not share with the one before it, and gives the keys back whole', () => {
    const code =
      `const en = { 'view.run.title': 'A', 'view.run.tip': 'B', 'view.run': 'C', 'other': '' };\n` +
      `const de = { 'view.run.title': 'D', 'view.run.tip': 'E', 'view.run': 'F', 'other': 'G' };`;
    expect(pack(code)).not.toContain('view.run.tip');
    expect(run(code).en).toEqual({ 'view.run.title': 'A', 'view.run.tip': 'B', 'view.run': 'C', other: '' });
    expect(run(code).de).toEqual({ 'view.run.title': 'D', 'view.run.tip': 'E', 'view.run': 'F', other: 'G' });
  });

  it('joins the texts with a character none of them holds, and fails when there is none left', () => {
    const tables = run(`const en = { 'a': 'x~y', 'b': 'p|q' };\nconst de = { 'a': '~', 'b': '|' };`);
    expect(tables.en).toEqual({ a: 'x~y', b: 'p|q' });
    expect(tables.de).toEqual({ a: '~', b: '|' });
    expect(() => pack(`const en = { 'a': '~|^\`#' };\nconst de = { 'a': 'A' };`)).toThrow(/every separator/);
  });

  it.each([
    ['a key written without quotes', `const en = { a: 'A' }; const de = { 'a': 'A' };`, /not `'key': 'text'`/],
    ['a missing key', `const en = { 'a': 'A', 'b': 'B' }; const de = { 'b': 'B' };`, /`de` lacks 1 key\(s\) of `en`: a/],
    ['a key too many', `const en = { 'a': 'A' }; const de = { 'a': 'A', 'z': 'Z' };`, /`de` holds 1 key\(s\) `en` does not have: z/],
    ['a key twice in the second language', `const en = { 'a': 'A' }; const de = { 'a': 'A', 'a': 'B' };`, /`de` holds the key 'a' twice/],
    ['a key twice in the first', `const en = { 'a': 'A', 'a': 'B' }; const de = { 'a': 'A' };`, /`en` holds the key 'a' twice/],
    ['a text that is built', `const en = { 'a': 'A' }; const de = { 'a': 'A' + 'B' };`, /the text of 'a' is not a plain string/],
    ['a template as text', 'const en = { \'a\': \'A\' }; const de = { \'a\': `A` };', /the text of 'a' is not a plain string/],
    ['a number as text', `const en = { 'a': 1 }; const de = { 'a': 'A' };`, /the text of 'a' is not a plain string/],
    ['a key that is a number', `const en = { 'b': 'B', '1': 'A' }; const de = { 'b': 'B', '1': 'A' };`, /the key '1' is a number/],
    ['a spread', `const base = {}; const en = { 'a': 'A' }; const de = { ...base, 'a': 'A' };`, /not `'key': 'text'`/],
    ['a computed key', `const k = 'a'; const en = { 'a': 'A' }; const de = { [k]: 'A' };`, /not `'key': 'text'`/],
    ['no second language', `const en = { 'a': 'A' };`, /no top-level `const de = \{ \.\.\. \}`/],
    ['no first language', `const de = { 'a': 'A' };`, /no top-level `const en = \{ \.\.\. \}`/],
    ['a language that is not an object', `const en = { 'a': 'A' }; const de = load();`, /`de` is not an object literal/],
    ['a language declared with let', `const en = { 'a': 'A' }; let de = { 'a': 'A' };`, /no top-level `const de/],
    ['an empty language', `const en = {}; const de = {};`, /`en` is empty/],
    ['the second language written first', `const de = { 'a': 'A' }; const en = { 'a': 'A' };`, /`de` is written before `en`/],
  ])('fails for %s and names the file', (_what, code, message) => {
    expect(() => pack(code)).toThrow(message);
    expect(() => pack(code)).toThrow(/packWords: words\.ts: /);
  });
});
