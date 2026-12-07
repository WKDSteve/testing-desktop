// The editor of the web variant over a folder: the page's own editor (src/lib/editor.svelte.ts) with the source of a
// folder (src/web/cases-source.ts) and the real core as WebAssembly. The folder is one in memory; the browser's File
// System Access is the e2e-web's to test.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError } from 'appkit-ui/client';
import { describe, expect, it } from 'vitest';
import { Editor } from '../src/lib/editor.svelte';
import { startCore } from '../src/web/core';
import { CASE_ONLY, digestOf, downloadFolder, FolderCasesSource, READ_ONLY, type CaseFolder } from '../src/web/cases-source';
import type { DirHandleLike } from 'appkit-web/folder';
import { coreWasmPath } from './core-wasm.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, '..', '..', 'crates', 'testcase-core', 'tests', 'fixtures');
const built = existsSync(coreWasmPath());

/** A folder in memory with the fixtures of the core (two cases, a module, a list) and a file of no schema. */
function memory(): CaseFolder & { files: Map<string, string> } {
  const files = new Map<string, string>(readdirSync(FIXTURES).map((n) => [n, readFileSync(join(FIXTURES, n), 'utf8')]));
  files.set('notes.md', '# not a case');
  return {
    files,
    names: () => Promise.resolve([...files.keys()]),
    read: (name) => Promise.resolve(files.get(name) ?? null),
    write: (name, text) => {
      files.set(name, text);
      return Promise.resolve();
    },
    remove: (name) => {
      if (!files.delete(name)) return Promise.reject(new Error(`no ${name}`));
      return Promise.resolve();
    },
  };
}

async function setUp() {
  const folder = memory();
  const source = new FolderCasesSource(folder, await startCore(readFileSync(coreWasmPath())));
  const editor = new Editor(source, 'web');
  await editor.load();
  return { folder, source, editor };
}

describe('the digest of a text', () => {
  it('is SHA-256 of its UTF-8 bytes, in hex', async () => {
    expect(await digestOf('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe.runIf(built)('the editor over a folder of the web variant', () => {
  it('lists the files of the schema, as the hub does, and says nothing of git', async () => {
    const { editor, source } = await setUp();
    expect(editor.rows?.map((r) => r.file)).toEqual(['float.case.json', 'login.module.json', 'sign-in.case.json', 'smoke.list.json']);
    expect(editor.rows?.every((r) => r.problems === 0 && r.changed === null)).toBe(true);
    expect(editor.members).toEqual({ 'smoke.list.json': ['sign-in', 'float'] });
    expect(await source.casesChanged('web')).toMatchObject({ files: null });
  });

  it('saves a change in the canonical form, checked by the core', async () => {
    const { editor, folder } = await setUp();
    await editor.openFile('sign-in.case.json');
    expect(editor.open?.problems).toEqual([]);
    editor.edit({ ...editor.draft, title: 'Sign in again' });
    await editor.checkNow();
    expect(editor.checked?.problems).toEqual([]);
    expect(await editor.save()).toBe(true);
    const text = folder.files.get('sign-in.case.json') ?? '';
    expect(text).toContain('"title": "Sign in again"');
    expect(editor.open?.digest).toBe(await digestOf(text));
    // a problem the core finds is shown at its field, and saved along (as the hub saves it)
    editor.edit({ ...editor.draft, title: 7 });
    await editor.checkNow();
    expect(editor.checked?.problems.map((p) => p.field)).toEqual(['title']);
  });

  it('does not write over a file that changed since it was read: the editor offers what to do', async () => {
    const { editor, folder } = await setUp();
    await editor.openFile('sign-in.case.json');
    folder.files.set('sign-in.case.json', (folder.files.get('sign-in.case.json') ?? '').replace('"title": "', '"title": "Elsewhere: '));
    editor.edit({ ...editor.draft, title: 'Mine' });
    expect(await editor.save()).toBe(false);
    expect(editor.error?.code).toBe('conflict');
    expect(folder.files.get('sign-in.case.json')).toContain('Elsewhere: ');
    expect(await editor.resolveConflict('overwrite')).toBe(true);
    expect(folder.files.get('sign-in.case.json')).toContain('"title": "Mine"');
  });

  it('refuses a doc that is no file of its name, and writes nothing', async () => {
    const { editor, folder, source } = await setUp();
    await editor.openFile('float.case.json');
    const before = folder.files.get('float.case.json');
    const error = await source.caseWrite('web', 'float.case.json', editor.open?.digest ?? null, { ...editor.draft, id: 'other' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('refused');
    expect((error as ApiError).message).toContain('float.case.json: id: id is "other"');
    expect(folder.files.get('float.case.json')).toBe(before);
  });

  it('creates a file, and a second one of the name is changed under it', async () => {
    const { editor, folder } = await setUp();
    expect(await editor.create('module', 'nav', 'Navigation', 'browser')).toBe(true);
    expect(JSON.parse(folder.files.get('nav.module.json') ?? '{}')).toMatchObject({ kind: 'module', engine: 'browser', targets: {} });
    expect(await editor.create('module', 'nav', 'Navigation', 'browser')).toBe(false);
    expect(editor.error?.code).toBe('changed');
  });

  it('renames a case with the list that names it, and takes the old file away', async () => {
    const { editor, folder } = await setUp();
    expect(await editor.rename('sign-in.case.json', 'log-in')).toBe(true);
    expect(folder.files.has('sign-in.case.json')).toBe(false);
    expect(JSON.parse(folder.files.get('log-in.case.json') ?? '{}').id).toBe('log-in');
    expect(JSON.parse(folder.files.get('smoke.list.json') ?? '{}').cases).toEqual(['log-in', 'float']);
    expect(editor.rows?.map((r) => r.file)).toContain('log-in.case.json');
    // taken, and no id: refused with the hub's codes
    expect(await editor.rename('log-in.case.json', 'float')).toBe(false);
    expect(editor.error?.code).toBe('taken');
    expect(await editor.rename('log-in.case.json', 'no way')).toBe(false);
    expect(editor.error?.code).toBe('bad_id');
    // only the case: File System Access cannot rename, the text would go into the file of the old name
    const before = new Map(folder.files);
    expect(await editor.rename('log-in.case.json', 'Log-in')).toBe(false);
    expect(editor.error).toEqual({ code: 'refused', message: CASE_ONLY });
    expect(folder.files).toEqual(before);
  });

  it('takes a file away on the digest it read, and not one that changed since', async () => {
    const { editor, folder, source } = await setUp();
    expect(await editor.remove('float.case.json')).toBe(true);
    expect(folder.files.has('float.case.json')).toBe(false);
    const digest = await digestOf(folder.files.get('login.module.json') ?? '');
    folder.files.set('login.module.json', `${folder.files.get('login.module.json') ?? ''}\n`);
    await expect(source.caseDelete('web', 'login.module.json', digest)).rejects.toMatchObject({ code: 'changed' });
    await expect(source.caseDelete('web', 'gone.case.json', digest)).rejects.toMatchObject({ code: 'not_found' });
    await expect(source.caseFile('web', 'gone.case.json')).rejects.toMatchObject({ status: 404 });
    expect(folder.files.has('login.module.json')).toBe(true);
  });

  it('gives the catalog of an engine, and none of an engine that is not one', async () => {
    const { source } = await setUp();
    expect(await source.caseCatalog('browser')).toMatchObject({ engine: 'browser', kind: 'hub.case-catalog' });
    await expect(source.caseCatalog('nope')).rejects.toMatchObject({ code: 'not_found' });
  });
});

/** A folder as an input gives it (appkit-web's folderOfFiles): path -> text, read only. */
function picked(files: Record<string, string>, name = 'repo'): DirHandleLike {
  const dir = (prefix: string, dirName: string): DirHandleLike => ({
    kind: 'directory',
    name: dirName,
    async *values() {
      const seen = new Set<string>();
      for (const path of Object.keys(files)) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const head = rest.split('/')[0] as string;
        if (seen.has(head)) continue;
        seen.add(head);
        if (rest.includes('/')) yield dir(`${prefix}${head}/`, head);
        else {
          const bytes = new TextEncoder().encode(files[path]);
          yield { kind: 'file' as const, name: head, getFile: () => Promise.resolve({ size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.slice().buffer) }) };
        }
      }
    },
  });
  return dir('', name);
}

describe.runIf(built)('the editor over a folder read through an input', () => {
  const fixtures = () =>
    Object.fromEntries(readdirSync(FIXTURES).map((n) => [`TESTS/cases/${n}`, readFileSync(join(FIXTURES, n), 'utf8')]));

  it('reads TESTS/cases of the folder, and a save is a download of the canonical text', async () => {
    const downloads: [string, string][] = [];
    const folder = await downloadFolder(picked({ ...fixtures(), 'README.md': '# x', 'TESTS/other.case.json': '{}' }), (n, text) => downloads.push([n, text]));
    expect((await folder.names()).sort()).toEqual(['float.case.json', 'login.module.json', 'sign-in.case.json', 'smoke.list.json']);
    const editor = new Editor(new FolderCasesSource(folder, await startCore(readFileSync(coreWasmPath())), true), 'web');
    await editor.load();
    await editor.openFile('float.case.json');
    editor.edit({ ...editor.draft, title: 'Floating, downloaded' });
    expect(await editor.save()).toBe(true);
    expect(downloads.map(([n]) => n)).toEqual(['float.case.json']);
    expect(downloads[0]?.[1]).toContain('"title": "Floating, downloaded"');
    // the editor goes on from the saved text: a second save is on its digest
    editor.edit({ ...editor.draft, title: 'Again' });
    expect(await editor.save()).toBe(true);
    expect(downloads).toHaveLength(2);
  });

  it('takes no rename and no delete, and says why', async () => {
    const downloads: string[] = [];
    const folder = await downloadFolder(picked(fixtures()), (n) => downloads.push(n));
    const editor = new Editor(new FolderCasesSource(folder, await startCore(readFileSync(coreWasmPath())), true), 'web');
    await editor.load();
    expect(await editor.rename('float.case.json', 'sink')).toBe(false);
    expect(editor.error).toEqual({ code: 'refused', message: READ_ONLY });
    expect(await editor.remove('float.case.json')).toBe(false);
    expect(editor.error?.code).toBe('refused');
    // refused before anything is written: no file of the new name, no download
    expect((await folder.names()).sort()).toEqual(['float.case.json', 'login.module.json', 'sign-in.case.json', 'smoke.list.json']);
    expect(downloads).toEqual([]);
  });

  it('takes the chosen folder itself when it has no TESTS/cases', async () => {
    const folder = await downloadFolder(picked({ 'a.case.json': '{}', 'notes.txt': 'x' }), () => undefined);
    expect(await folder.names()).toEqual(['a.case.json']);
  });
});
