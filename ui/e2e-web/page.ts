// What the tests of the web variant share: the built file, the golden export as a fake folder, and the watch on what the
// page must never do (a request, a violation of its policy; the kit's, appkit-web/e2e).

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { violations, watchPage as watchKitPage, type Watch } from 'appkit-web/e2e';

const here = dirname(fileURLToPath(import.meta.url));
export const FILE = resolve(here, '..', 'dist-web', 'testing.html');
export const GOLDEN = resolve(here, '..', '..', 'crates', 'testing-hub', 'tests', 'fixtures', 'golden-export');

/** The fixtures of the core of the test case editor: a folder of test cases. */
export const CASES = resolve(here, '..', '..', 'crates', 'testcase-core', 'tests', 'fixtures');

export type { Watch };
export { violations };

export function pageUrl(): string {
  if (!existsSync(FILE)) throw new Error(`${FILE} is not there: run "pnpm web:build" first`);
  return pathToFileURL(FILE).href;
}

export function watchPage(page: Page): Promise<Watch> {
  return watchKitPage(page, { pageUrl: pageUrl() });
}

/** The golden export: path relative to its root -> text. */
export function exportFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(GOLDEN, path).replaceAll('\\', '/')] = readFileSync(path, 'utf8');
    }
  };
  walk(GOLDEN);
  return files;
}

export const RECORDING = resolve(here, '..', '..', 'crates', 'testing-hub', 'tests', 'fixtures', 'recording');

/** The recording of a stepped run a real run of testing.nvim left: the folder with `events.jsonl`. */
export function recordingFiles(): Record<string, string> {
  return { 'events.jsonl': readFileSync(join(RECORDING, 'events.jsonl'), 'utf8') };
}

/** The recording with the events `match` picks changed by `change`. */
export function changedRecording(match: (event: Record<string, unknown>) => boolean, change: (event: Record<string, unknown>) => void): string {
  const lines = (recordingFiles()['events.jsonl'] as string).split('\n').filter((line) => line.trim() !== '');
  return (
    lines
      .map((line) => {
        const event = JSON.parse(line) as Record<string, unknown>;
        if (match(event)) change(event);
        return JSON.stringify(event);
      })
      .join('\n') + '\n'
  );
}

/** A file of a fake folder that is not text: its bytes, as the fake folder takes them. */
export function binary(bytes: Uint8Array): string {
  return `base64:${Buffer.from(bytes).toString('base64')}`;
}

/** The export with one document changed by `change`, and its size and sum in the manifest made right. */
export function changed(files: Record<string, string>, path: string, change: (doc: Record<string, unknown>) => void): Record<string, string> {
  const doc = JSON.parse(files[path] as string) as Record<string, unknown>;
  change(doc);
  const text = JSON.stringify(doc);
  const manifest = JSON.parse(files['testing-export.json'] as string) as { files: { path: string; bytes: number; sha256: string }[] };
  for (const entry of manifest.files) {
    if (entry.path === path) {
      entry.bytes = Buffer.byteLength(text);
      entry.sha256 = createHash('sha256').update(text).digest('hex');
    }
  }
  return { ...files, [path]: text, 'testing-export.json': JSON.stringify(manifest) };
}

/**
 * A `showDirectoryPicker` that hands out `files` as a folder, read-only like the page asks for it. `window.__disk.set` is
 * the other program in the folder: new text, newer time. The permission is `granted`. A handle of this fake does not
 * clone into IndexedDB, as a real one does: that the page keeps its folders is the hand run on a real machine.
 */
export async function fakePicker(page: Page, files: Record<string, string>, name = 'testing-results'): Promise<void> {
  await page.addInitScript(
    ({ tree, rootName }: { tree: Record<string, string>; rootName: string }) => {
      const enc = new TextEncoder();
      const disk = new Map<string, { bytes: Uint8Array; time: number }>();
      let clock = 1_700_000_000_000;
      // `base64:<...>` is a file that is not text (a picture of a recording).
      const bytesOf = (text: string) => (text.startsWith('base64:') ? Uint8Array.from(atob(text.slice(7)), (c) => c.charCodeAt(0)) : enc.encode(text));
      const put = (path: string, text: string) => disk.set(path, { bytes: bytesOf(text), time: (clock += 5000) });
      for (const [path, text] of Object.entries(tree)) put(path, text);
      const dir = (prefix: string, dirName: string): unknown => ({
        kind: 'directory',
        name: dirName,
        queryPermission: () => Promise.resolve('granted'),
        requestPermission: () => Promise.resolve('granted'),
        async *values() {
          // how often the page looked into the folder (`window.__listings`), for the tests of a page in the background
          (win['__listings'] as { n: number }).n += 1;
          const seen = new Set<string>();
          for (const [path, file] of disk) {
            if (!path.startsWith(prefix)) continue;
            const rest = path.slice(prefix.length);
            const head = rest.split('/')[0] as string;
            if (seen.has(head)) continue;
            seen.add(head);
            if (rest.includes('/')) {
              yield dir(`${prefix}${head}/`, head);
            } else {
              yield {
                kind: 'file',
                name: head,
                getFile: () =>
                  Promise.resolve({
                    size: file.bytes.length,
                    lastModified: file.time,
                    arrayBuffer: () => Promise.resolve(file.bytes.slice().buffer),
                  }),
              };
            }
          }
        },
      });
      const win = window as unknown as Record<string, unknown>;
      win['__pickerOptions'] = [] as unknown[];
      win['__listings'] = { n: 0 };
      win['showDirectoryPicker'] = (options: unknown) => {
        (win['__pickerOptions'] as unknown[]).push(options);
        return Promise.resolve(dir('', rootName));
      };
      win['__disk'] = { set: put, remove: (path: string) => disk.delete(path) };
    },
    { tree: files, rootName: name },
  );
}

/** A browser without `showDirectoryPicker`, as Firefox and Safari are (there it takes nothing away). */
export async function withoutPicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>)['showDirectoryPicker'];
    delete (Object.getPrototypeOf(window) as Record<string, unknown>)['showDirectoryPicker'];
    delete (Window.prototype as unknown as Record<string, unknown>)['showDirectoryPicker'];
  });
}

/** Open the page and the fake folder, up to the overview. */
export async function openExport(page: Page): Promise<void> {
  await page.goto(pageUrl());
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await page.getByRole('heading', { name: 'Repositories' }).waitFor();
}

/** The test cases of testcase-core's fixtures as a repository folder: `TESTS/cases/<name>` -> text, and a README. */
export function caseFiles(): Record<string, string> {
  const files: Record<string, string> = { 'README.md': '# a repository' };
  for (const name of readdirSync(CASES)) if (name.endsWith('.json')) files[`TESTS/cases/${name}`] = readFileSync(join(CASES, name), 'utf8');
  return files;
}

/**
 * A folder the page may write, as the File System Access API gives one: `showDirectoryPicker` answers it, and the page
 * lists, reads, writes and takes away its files. `window.__cases` is its content (path -> text), for the test to read and
 * change behind the page's back.
 */
export async function fakeWritablePicker(page: Page, files: Record<string, string>, name = 'my-repo'): Promise<void> {
  await page.addInitScript(
    ({ tree, rootName }: { tree: Record<string, string>; rootName: string }) => {
      const disk = new Map<string, string>(Object.entries(tree));
      // the lastModified of each file, a clock that moves on every write: what a real folder gives, so the page sees a
      // change behind its back
      let clock = 1;
      const times = new Map<string, number>();
      const put = (path: string, text: string) => {
        disk.set(path, text);
        times.set(path, clock++);
      };
      const notFound = () => new DOMException('no such entry', 'NotFoundError');
      const fileHandle = (path: string, fileName: string): unknown => ({
        kind: 'file',
        name: fileName,
        getFile: () => {
          const text = disk.get(path);
          if (text === undefined) return Promise.reject(notFound());
          const blob = new Blob([text]);
          return Promise.resolve({ size: blob.size, lastModified: times.get(path) ?? 0, text: () => blob.text() });
        },
        createWritable: () => {
          let written = '';
          return Promise.resolve({
            write: (chunk: string) => Promise.resolve(void (written += chunk)),
            close: () => Promise.resolve(put(path, written)),
            abort: () => Promise.resolve(),
          });
        },
      });
      const dir = (prefix: string, dirName: string): unknown => ({
        kind: 'directory',
        name: dirName,
        async *entries() {
          const seen = new Set<string>();
          for (const path of [...disk.keys()]) {
            if (!path.startsWith(prefix)) continue;
            const rest = path.slice(prefix.length);
            const head = rest.split('/')[0] as string;
            if (seen.has(head)) continue;
            seen.add(head);
            yield [head, rest.includes('/') ? dir(`${prefix}${head}/`, head) : fileHandle(path, head)];
          }
        },
        // a folder is there once a file lies below it; `create` hands out one that is not yet
        getDirectoryHandle: (sub: string, options?: { create?: boolean }) =>
          options?.create || [...disk.keys()].some((p) => p.startsWith(`${prefix}${sub}/`)) ? Promise.resolve(dir(`${prefix}${sub}/`, sub)) : Promise.reject(notFound()),
        getFileHandle: (fileName: string, options?: { create?: boolean }) => {
          const path = `${prefix}${fileName}`;
          if (!disk.has(path) && !options?.create) return Promise.reject(notFound());
          if (!disk.has(path)) put(path, '');
          return Promise.resolve(fileHandle(path, fileName));
        },
        removeEntry: (fileName: string) => (disk.delete(`${prefix}${fileName}`) ? Promise.resolve() : Promise.reject(notFound())),
      });
      const win = window as unknown as Record<string, unknown>;
      win['__pickerOptions'] = [] as unknown[];
      win['showDirectoryPicker'] = (options: unknown) => {
        (win['__pickerOptions'] as unknown[]).push(options);
        return Promise.resolve(dir('', rootName));
      };
      win['__cases'] = {
        get: (path: string) => disk.get(path) ?? null,
        set: (path: string, text: string) => put(path, text),
        paths: () => [...disk.keys()].sort(),
      };
    },
    { tree: files, rootName: name },
  );
}
