import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Route } from '@playwright/test';
import { expect, test } from './load-guard';
import { exportFiles } from './page';

// testing mobil loads an export from GitHub, in a phone's window: the built page under the policy of the shell's WebView
// (mobile/tauri.conf.json), a stand-in for the shell that keeps the token, and a stand-in for api.github.com. The real
// GitHub, the Keystore and a real phone are the hand run.

test.use({ locale: 'en-US', viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });

const here = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(here, '..', 'dist-mobile');
const CONF = JSON.parse(readFileSync(resolve(here, '..', '..', 'mobile', 'tauri.conf.json'), 'utf8')) as {
  app: { security: { csp: Record<string, string> } };
};
const CSP = Object.entries(CONF.app.security.csp).map(([name, value]) => `${name} ${value}`).join('; ');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
// made up, like everything here
const TOKEN = 'github_pat_madeUp0123456789';

let server: Server;
let origin = '';

test.beforeAll(async () => {
  if (!existsSync(join(DIST, 'index.mobile.html'))) throw new Error(`${DIST} is not built: run "pnpm mobile:build" first`);
  server = createServer((req, res) => {
    const name = (req.url ?? '/').split('?')[0]!.replace(/^\/+/, '') || 'index.mobile.html';
    const file = resolve(DIST, name);
    if (!file.startsWith(DIST) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP })
      .end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
test.afterAll(() => server.close());

type Files = Record<string, string>;
const sha1 = (text: string): string => createHash('sha1').update(text).digest('hex');
const blobId = (text: string): string => sha1(`blob ${Buffer.byteLength(text)}\0${text}`);

/** The golden export with a first repository of another name, its sums right. */
function exportNamed(name: string): Files {
  const files = exportFiles();
  const fleet = JSON.parse(files['fleet.json']!) as { digest: string; repos: { name: string }[] };
  fleet.repos[0]!.name = name;
  // the page takes only a fleet with another digest for a new one
  fleet.digest = `sha256:${sha1(name).slice(0, 16)}`;
  files['fleet.json'] = JSON.stringify(fleet);
  const manifest = JSON.parse(files['testing-export.json']!) as { files: { path: string; bytes: number; sha256: string }[] };
  const entry = manifest.files.find((f) => f.path === 'fleet.json')!;
  entry.bytes = Buffer.byteLength(files['fleet.json']);
  entry.sha256 = createHash('sha256').update(files['fleet.json']).digest('hex');
  files['testing-export.json'] = JSON.stringify(manifest);
  return files;
}

/** What stands in for GitHub: one account with some repositories, and every request that came. */
class FakeGitHub {
  readonly asked: string[] = [];
  /** The paths whose contents were fetched. */
  readonly fetched: string[] = [];
  mode: 'up' | 'down' | 'expired' = 'up';
  private commits: Files[];
  private readonly others: Record<string, Files> = { 'sample/notes': { 'README.md': 'notes' } };

  constructor(first: Files) {
    this.commits = [first];
  }

  push(files: Files): void {
    this.commits.push(files);
  }

  private json(route: Route, body: unknown, status = 200): Promise<void> {
    return route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  }

  async answer(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    this.asked.push(`${request.method()} ${url.pathname}`);
    if (this.mode === 'down') return route.abort('internetdisconnected');
    if (this.mode === 'expired' || request.headers()['authorization'] !== `Bearer ${TOKEN}`) return this.json(route, { message: 'Bad credentials' }, 401);
    if (url.pathname === '/user') return this.json(route, { login: 'sample' });
    const repo = (name: string) => ({
      full_name: name,
      private: name === 'sample/exports',
      default_branch: 'main',
      permissions: { push: false },
      description: null,
      pushed_at: '2027-01-01T10:00:00Z',
    });
    if (url.pathname === '/user/repos') return this.json(route, ['sample/notes', 'sample/exports', 'sample/site'].map(repo));
    const [, , owner, name, kind, ...rest] = url.pathname.split('/');
    const commits = name === 'exports' ? this.commits : [this.others[`${owner}/${name}`] ?? {}];
    const id = (i: number): string => sha1(`${name} commit ${i}`);
    const treeOf = (i: number): string => sha1(`${name} tree ${i}`);
    if (kind === 'branches') {
      const i = commits.length - 1;
      return this.json(route, { commit: { sha: id(i), commit: { tree: { sha: treeOf(i) } } } });
    }
    if (kind === 'git' && rest[0] === 'trees') {
      const files = commits.find((_, i) => treeOf(i) === rest[1]) ?? {};
      const tree = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', mode: '100644', sha: blobId(text), size: text.length }));
      return this.json(route, { truncated: false, tree });
    }
    if (kind === 'compare') {
      const [from, to] = rest[0]!.split('...').map((sha) => commits[commits.findIndex((_, i) => id(i) === sha)]!);
      const files = Object.entries(to!)
        .filter(([path, text]) => from![path] !== text)
        .map(([filename, text]) => ({ filename, status: 'modified', sha: blobId(text) }));
      return this.json(route, { status: 'ahead', files });
    }
    if (url.pathname === '/graphql') {
      const { variables } = request.postDataJSON() as { variables: Record<string, string> };
      const repository: Record<string, unknown> = {};
      for (const [key, sha] of Object.entries(variables)) {
        if (!/^o\d+$/.test(key)) continue;
        for (const files of [...this.commits, ...Object.values(this.others)]) {
          const found = Object.entries(files).find(([, text]) => blobId(text) === sha);
          if (!found) continue;
          if (!this.fetched.includes(found[0])) this.fetched.push(found[0]);
          repository[`b${key.slice(1)}`] = { text: found[1], isBinary: false, isTruncated: false };
        }
      }
      return this.json(route, { data: { repository } });
    }
    return this.json(route, { message: 'Not Found' }, 404);
  }
}

/** A phone that is not paired: the shell keeps the token (here, outside the page), GitHub is the stand-in. */
async function phone(page: Page, github: FakeGitHub): Promise<{ token: () => string | null; blocked: string[] }> {
  let token: string | null = null;
  const blocked: string[] = [];
  page.on('console', (line) => {
    if (/Content Security Policy/i.test(line.text())) blocked.push(line.text());
  });
  await page.exposeFunction('__keep', (cmd: string, value?: string) => {
    if (cmd === 'github_token_save') token = value ?? null;
    if (cmd === 'github_token_forget') token = null;
    return token;
  });
  await page.addInitScript(() => {
    const win = window as unknown as Record<string, unknown>;
    win['__TAURI_INTERNALS__'] = {
      invoke(cmd: string, args?: { token?: string }): Promise<unknown> {
        if (cmd.startsWith('github_token')) return (win['__keep'] as (c: string, v?: string) => Promise<unknown>)(cmd, args?.token);
        if (cmd === 'phone_state') return Promise.resolve({ paired: false, way: null, hub: null, name: null, confirm: false, vault: false });
        return Promise.reject({ kind: 'failed' });
      },
    };
  });
  await page.route('https://api.github.com/**', (route) => github.answer(route));
  return { token: () => token, blocked };
}

/** From the page of a phone that is not paired to the window with the repositories. */
async function signIn(page: Page): Promise<void> {
  await page.goto(`${origin}/`);
  await page.getByText('Load from GitHub').first().click();
  await page.getByRole('button', { name: 'Load from GitHub' }).click();
  await page.getByLabel('Token', { exact: true }).fill(TOKEN);
  await page.getByRole('button', { name: 'Use this token' }).click();
  await expect(page.getByRole('dialog', { name: 'Repository on GitHub' })).toBeVisible();
}

async function choose(page: Page, search: string, name: string): Promise<void> {
  const window = page.getByRole('dialog', { name: 'Repository on GitHub' });
  await window.getByLabel('Search repositories').fill(search);
  await window.getByRole('button', { name: new RegExp(name) }).click();
  await page.getByRole('button', { name: 'Load', exact: true }).click();
}

/** Every file the page keeps in its own storage, as `path: text`. */
const kept = (page: Page): Promise<Record<string, string>> =>
  page.evaluate(async () => {
    const out: Record<string, string> = {};
    const walk = async (dir: FileSystemDirectoryHandle, at: string): Promise<void> => {
      for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        const path = at + entry.name;
        if (entry.kind === 'directory') await walk(entry as FileSystemDirectoryHandle, `${path}/`);
        else out[path] = await (await (entry as FileSystemFileHandle).getFile()).text();
      }
    };
    await walk(await navigator.storage.getDirectory(), '');
    return out;
  });

const row = (page: Page, name: string) => page.locator('[data-open]').filter({ hasText: name });

test('an export is loaded from a repository found by its name, stays on the phone, and is fetched anew by a tap', async ({ page }, testInfo) => {
  const github = new FakeGitHub({ ...exportNamed('first-state'), 'private/diary.md': 'not an export', 'README.md': 'x' });
  const shell = await phone(page, github);
  await signIn(page);
  // the rows of the phone page do not reach into the window of the kit
  const left = async (label: string | RegExp) => (await page.getByRole('dialog').getByLabel(label).boundingBox())!.x;
  expect(await left('Or an address')).toBe(await left('Search repositories'));
  await testInfo.attach('choice', { body: await page.screenshot(), contentType: 'image/png' });
  await choose(page, 'exp', 'sample/exports');

  await expect(row(page, 'first-state')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Testing' })).toBeFocused();
  await expect(page.getByText(/loaded .* · GitHub: sample\/exports/)).toBeVisible();
  await testInfo.attach('loaded', { body: await page.screenshot(), contentType: 'image/png' });
  // only the files of an export were fetched and are kept; the token is with the shell alone
  expect(github.fetched.filter((path) => !/^(testing-export|fleet|repos\/[^/]+)\.json$/.test(path) && !path.startsWith('repos/'))).toEqual([]);
  const files = await kept(page);
  expect(Object.keys(files).some((path) => path.includes('diary') || path.includes('findings'))).toBe(false);
  expect(JSON.stringify(files)).not.toContain(TOKEN);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]))).not.toContain(TOKEN);
  expect(shell.token()).toBe(TOKEN);

  // the app opened again: what was loaded is there, and GitHub is not asked
  github.asked.length = 0;
  await page.reload();
  await expect(row(page, 'first-state')).toBeVisible();
  expect(github.asked).toEqual([]);

  github.push(exportNamed('second-state'));
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(row(page, 'second-state')).toBeVisible();
  await expect(row(page, 'first-state')).toHaveCount(0);
  expect(shell.blocked).toEqual([]);
});

test('a fetch that was cut short is put right by the next one', async ({ page }) => {
  const github = new FakeGitHub(exportNamed('first-state'));
  await phone(page, github);
  await signIn(page);
  await choose(page, 'exp', 'sample/exports');
  await expect(row(page, 'first-state')).toBeVisible();
  // half of a state that came between: the file is there, the note of its commit is not
  await page.evaluate(async () => {
    const copy = await (await navigator.storage.getDirectory()).getDirectoryHandle('github-export');
    const file = await (await copy.getDirectoryHandle('files')).getFileHandle('fleet.json');
    const out = await file.createWritable();
    await out.write('{"half": true}');
    await out.close();
  });
  github.push(exportNamed('second-state'));
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(row(page, 'second-state')).toBeVisible();
});

test('a repository without an export says so and leaves nothing on the phone', async ({ page }) => {
  const github = new FakeGitHub(exportNamed('first-state'));
  await phone(page, github);
  await signIn(page);
  await choose(page, 'notes', 'sample/notes');
  await expect(page.getByRole('alert')).toContainText('sample/notes has no export of testing in this branch');
  expect(await kept(page)).toEqual({});
  expect(github.fetched).toEqual([]);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Pair this phone' })).toBeVisible();
});

test('without a network and with a token that ran out the export stays, and the page says which it is', async ({ page }) => {
  const github = new FakeGitHub(exportNamed('first-state'));
  await phone(page, github);
  await signIn(page);
  await choose(page, 'exp', 'sample/exports');
  await expect(row(page, 'first-state')).toBeVisible();
  for (const [mode, words] of [['down', 'GitHub does not answer'], ['expired', 'GitHub does not take the token any more']] as const) {
    github.mode = mode;
    await page.getByRole('button', { name: 'Read again' }).click();
    await expect(page.getByText(words)).toBeVisible();
    await expect(row(page, 'first-state')).toBeVisible();
  }
});

test('disconnecting deletes the copy and the token, and the page pairs again', async ({ page }, testInfo) => {
  const github = new FakeGitHub(exportNamed('first-state'));
  const shell = await phone(page, github);
  await signIn(page);
  await choose(page, 'exp', 'sample/exports');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Connection' }).click();
  await expect(page.getByText('Token of sample')).toBeVisible();
  // it only reads: nothing here commits
  await expect(page.getByRole('button', { name: 'Commit and push' })).toHaveCount(0);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide).toBe(0);
  await testInfo.attach('connection', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  await page.getByRole('button', { name: 'Disconnect and delete' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pair this phone' })).toBeFocused();
  expect(shell.token()).toBeNull();
  expect(Object.keys(await kept(page)).filter((path) => path.includes('files/'))).toEqual([]);
});
