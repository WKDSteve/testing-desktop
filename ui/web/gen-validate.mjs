// Writes the checks the web page runs: Ajv compiled ahead of time, because the policy of the page has no 'unsafe-eval'
// and Ajv at run time needs `new Function`.
//
//   node web/gen-validate.mjs            (from ui/) writes src/web/validate.generated.js and
//                                        src/web/validate-session.generated.js
//
// In: src/web/testing-export.schema.json (the documents of an export) and src/web/testing-sheet-session.schema.json
// (the lines of the recording of a stepped run, `events.jsonl`), copies of the engine's at the commit of engine.lock
// (crates/testing-hub/tests/it/golden_copy.rs compares them). `web/web.test.mjs` fails when a file is not what this writes.
//
// The check of an export is that of a READER (testing.nvim docs/OUTPUT-FORMATS.md, "Rules for a reader"): it ignores
// a field it does not know, because the engine adds fields within v1 and announces them in `capabilities`. The schema
// of the engine stays strict (it checks the engine's own documents, a field nobody listed is refused there); the copy
// here is compiled with every `additionalProperties: false` taken out (`tolerant`), so a newer engine's export still
// opens. A known field keeps its type and its rules, a required one stays required, a higher `schema` and a `root` in
// the export form are still refused (`kind` tells the documents apart, `no_root` names `root` itself).

import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';

const here = dirname(fileURLToPath(import.meta.url));
export const SCHEMA = join(here, '..', 'src', 'web', 'testing-export.schema.json');
export const GENERATED = join(here, '..', 'src', 'web', 'validate.generated.js');
export const SESSION_SCHEMA = join(here, '..', 'src', 'web', 'testing-sheet-session.schema.json');
export const SESSION_GENERATED = join(here, '..', 'src', 'web', 'validate-session.generated.js');

/** `schema` without any `additionalProperties: false`: the schema of a reader that ignores unknown fields. */
export function tolerant(schema) {
  if (Array.isArray(schema)) return schema.map(tolerant);
  if (schema === null || typeof schema !== 'object') return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties' && value === false) continue;
    out[key] = tolerant(value);
  }
  return out;
}

/** Keywords whose value maps names to schemas: a name in there is no keyword, `title` may be a field of a document. */
const MAPS = new Set(['properties', 'patternProperties', '$defs', 'dependentSchemas']);
/** Keywords whose value is data, taken as it is. */
const DATA = new Set(['const', 'enum', 'default', 'examples', 'required']);

/**
 * `schema` without the words for a person (`title`, `description`): Ajv writes the schema into the module, and the page
 * would ship tens of kB of text nothing reads.
 */
export function bare(schema) {
  if (Array.isArray(schema)) return schema.map(bare);
  if (schema === null || typeof schema !== 'object') return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'title' || key === 'description') continue;
    if (DATA.has(key)) out[key] = value;
    else if (MAPS.has(key)) out[key] = Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, bare(sub)]));
    else out[key] = bare(value);
  }
  return out;
}

/** The end of the object literal that opens at `open` in `code`: the index after its brace. Braces in strings do not count. */
function endOfObject(code, open) {
  let depth = 0;
  for (let at = open; at < code.length; at++) {
    const c = code[at];
    if (c === '"') {
      for (at++; at < code.length && code[at] !== '"'; at++) if (code.charCodeAt(at) === 92) at++;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return at + 1;
  }
  throw new Error('an object of the generated check does not end');
}

/**
 * `code` with errors of two fields, `instancePath` and `keyword`: the page reads no other (the .d.ts files name them).
 * `schemaPath` and `params` are written out for every rule, and `params` holds on to whole parts of the schema.
 * An error of another form than Ajv writes today is a failure here, not a module that is quietly bigger.
 */
export function lean(code) {
  const head = /,schemaPath:"[^"]*",(keyword:"[^"]*"),params:(?={)/g;
  let out = '';
  let from = 0;
  for (let hit = head.exec(code); hit; hit = head.exec(code)) {
    out += `${code.slice(from, hit.index)},${hit[1]}`;
    from = endOfObject(code, head.lastIndex);
    head.lastIndex = from;
  }
  out += code.slice(from);
  if (/schemaPath:|params:/.test(out)) throw new Error('Ajv writes its errors in a form `lean` does not know');
  return out;
}

/**
 * The check of the schema in `file` as Ajv makes it, before `lean`. `messages: false`: the page names the place and the
 * keyword of an error, never the words of Ajv. `unicode: false`: a length in code units, so the code needs no helper of
 * Ajv at run time. `reader`: compile the schema as a reader reads (`tolerant`).
 */
export function compiled(file, reader = false) {
  const read = JSON.parse(readFileSync(file, 'utf8'));
  const schema = bare(reader ? tolerant(read) : read);
  const ajv = new Ajv2020.default({ strict: true, allErrors: false, messages: false, unicode: false, code: { source: true, esm: true, lines: true } });
  return { ajv, validate: ajv.compile(schema) };
}

/** The text of the module. */
function generateFrom(file, reader = false) {
  const { ajv, validate } = compiled(file, reader);
  const code = lean(standaloneCode.default(ajv, validate));
  return `// GENERATED by web/gen-validate.mjs from ${basename(file)}. Do not edit.\n// @ts-nocheck\n${code}\n`;
}

/** The check of a document of testing-export/1. */
export function generate() {
  return generateFrom(SCHEMA, true);
}

/** The check of one line of a recording (testing-sheet-session/1). */
export function generateSession() {
  return generateFrom(SESSION_SCHEMA);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(GENERATED, generate());
  console.log(`wrote ${GENERATED}`);
  writeFileSync(SESSION_GENERATED, generateSession());
  console.log(`wrote ${SESSION_GENERATED}`);
}
