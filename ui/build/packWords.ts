// A build step for the dictionaries of the page: the keys of the second language are not shipped a second time.
//
// A dictionary file (src/lib/i18n.ts, i18n-editor.ts) holds `const en = { 'key': 'text', ... }` and a `const de` with
// exactly the same keys. Shipped as written, every key is in the bundle twice (9 kB for the start of the page). This
// step rewrites `de` in the built code into the list of its texts in the order of the keys of `en`, and builds the
// object from the keys of `en` when the module loads. The source stays as it is, and so does what `de` holds.
//
// It never guesses: when a file does not have the expected form (no `en` or `de`, an entry that is not a plain
// `'key': 'text'`), when a key is there twice, or when the two languages do not have exactly the same keys, the build
// fails and names the file and the key. Only a build runs it (`apply: 'build'`): the dev server and the unit tests use
// the source as written.

import type { Plugin } from 'vite';

/** The part of an ESTree node this step reads (`parseAst` of Vite gives `start` and `end` on every node). */
interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

/** A parser of JavaScript (TypeScript is gone when a plugin without `enforce` sees the code). */
export type Parse = (code: string) => unknown;

/** The entries of a dictionary: its keys in the order written, and the text of each. */
interface Table {
  node: Node;
  keys: string[];
  texts: Map<string, string>;
}

const fail = (file: string, what: string): never => {
  throw new Error(`packWords: ${file}: ${what}`);
};

/** The object a top-level `const <name> = { ... }` holds, or nothing. */
function declared(program: Node, name: string): Node | null {
  for (const statement of program['body'] as Node[]) {
    const declaration = (statement.type === 'ExportNamedDeclaration' ? statement['declaration'] : statement) as Node | null;
    if (declaration?.type !== 'VariableDeclaration' || declaration['kind'] !== 'const') continue;
    for (const one of declaration['declarations'] as Node[]) {
      const id = one['id'] as Node;
      if (id.type === 'Identifier' && id['name'] === name) return (one['init'] as Node | null) ?? null;
    }
  }
  return null;
}

/** The entries of a dictionary object; anything but plain `'key': 'text'` entries, or a key twice, fails. */
function tableOf(file: string, name: string, node: Node | null): Table {
  if (node === null) return fail(file, `no top-level \`const ${name} = { ... }\``);
  if (node.type !== 'ObjectExpression') return fail(file, `\`${name}\` is not an object literal (${node.type})`);
  const keys: string[] = [];
  const texts = new Map<string, string>();
  for (const property of node['properties'] as Node[]) {
    const key = property['key'] as Node | undefined;
    const value = property['value'] as Node | undefined;
    const plain =
      property.type === 'Property' &&
      property['kind'] === 'init' &&
      property['computed'] === false &&
      property['method'] === false &&
      property['shorthand'] === false;
    if (!plain || key?.type !== 'Literal' || typeof key['value'] !== 'string') {
      return fail(file, `\`${name}\` holds an entry that is not \`'key': 'text'\` (at offset ${property.start})`);
    }
    const word = key['value'];
    if (value?.type !== 'Literal' || typeof value['value'] !== 'string') {
      return fail(file, `\`${name}\`: the text of '${word}' is not a plain string`);
    }
    if (texts.has(word)) return fail(file, `\`${name}\` holds the key '${word}' twice`);
    // `Object.keys` lists a key that reads as an array index before all others, whatever the order written.
    if (/^(0|[1-9]\d*)$/.test(word)) return fail(file, `\`${name}\`: the key '${word}' is a number, its place in the order is not the written one`);
    keys.push(word);
    texts.set(word, value['value']);
  }
  if (keys.length === 0) return fail(file, `\`${name}\` is empty`);
  return { node, keys, texts };
}

/**
 * The code of a dictionary file with `de` as a list of texts in the order of the keys of `en`. `code` is JavaScript;
 * `file` is only named in an error. Fails when the form is not the expected one or the keys of the two differ.
 */
export function packWords(code: string, file: string, parse: Parse): string {
  const program = parse(code) as Node;
  const en = tableOf(file, 'en', declared(program, 'en'));
  const de = tableOf(file, 'de', declared(program, 'de'));
  const missing = en.keys.filter((key) => !de.texts.has(key));
  const extra = de.keys.filter((key) => !en.texts.has(key));
  if (missing.length > 0) return fail(file, `\`de\` lacks ${missing.length} key(s) of \`en\`: ${missing.slice(0, 5).join(', ')}`);
  if (extra.length > 0) return fail(file, `\`de\` holds ${extra.length} key(s) \`en\` does not have: ${extra.slice(0, 5).join(', ')}`);
  if (de.node.start < en.node.end) return fail(file, '`de` is written before `en`');
  // JSON.stringify writes a JavaScript string literal of exactly this text.
  const list = en.keys.map((key) => JSON.stringify(de.texts.get(key))).join(',');
  const packed = `Object.fromEntries(((t)=>Object.keys(en).map((k,i)=>[k,t[i]]))([${list}]))`;
  return code.slice(0, de.node.start) + packed + code.slice(de.node.end);
}

/**
 * The Vite plugin: packs the dictionary files named (paths as the end of a module id, with `/`). The build fails when
 * one of them was not part of the build, so a moved file is noticed and not silently shipped unpacked.
 */
export function packWordsPlugin(files: readonly string[], parse: Parse): Plugin {
  const seen = new Set<string>();
  return {
    name: 'testing-desktop:pack-words',
    apply: 'build',
    buildStart() {
      seen.clear();
    },
    transform(code, id) {
      const path = id.split('?')[0]?.replace(/\\/g, '/') ?? '';
      const file = files.find((one) => path.endsWith(`/${one}`));
      if (file === undefined) return null;
      seen.add(file);
      return { code: packWords(code, file, parse), map: null };
    },
    buildEnd(error) {
      if (error) return;
      const absent = files.filter((file) => !seen.has(file));
      if (absent.length > 0) throw new Error(`packWords: not part of this build: ${absent.join(', ')}`);
    },
  };
}
