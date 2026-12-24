// A real hub for the browser tests: the binary of this repository and the real engine (a real Neovim and
// testing.nvim). The repositories are made here, in the temp dir, and their results come from real runs of
// testing.nvim into a state folder of the tests' own. Nothing of the machine's own repositories or state is read:
// the hub is given that root, that state folder and a data classes file of the tests.

import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  failAfterCleanup,
  pairingLink as pairing,
  removeTree,
  sessionToken as token,
  stopChild,
  type HubTarget,
} from 'appkit-web/e2e-node';
import { tempRoot } from './cleanup';
import { hubExe } from './exe';
import { hubLog } from './hublog';
import { e2ePort } from './port';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
/** Read when asked, not when this file is loaded: the global setup chooses the port after that. */
export const port = (): number => e2ePort(process.env);
export const origin = (): string => `http://127.0.0.1:${port()}`;

/** Looked for when the hub starts, not when this file is loaded: the unit tests of this file need no build. */
const exe = (): string => hubExe(repo);

/**
 * The environment of a run of the engine (a fixture's run, a run of a sheet) and of the hub: `base` with `extra`, but
 * without TESTING_HEAVY_RUN. Inside a heavy run (the step `e2e` of `testing ci commit`) the engine marks its children
 * with it (testing.nvim `testing.queue`), and a run so marked writes no line of metrics (`testing.metrics`, `from_env`):
 * it counts as part of the outer run. The runs of the tests and of their hub are runs of their own, counted in the
 * tests' metrics file; without this the fleet of the tests had no cost inside a `ci commit` only (as the sheets had,
 * testing-desktop@34a1f00).
 */
export function ownRunEnv(extra: NodeJS.ProcessEnv, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...base, ...extra };
  delete out['TESTING_HEAVY_RUN'];
  return out;
}

/** The checkout of testing.nvim the tests run: `TESTING_ENGINE_DIR`, else `$REPOS_DIR/testing.nvim`. */
function engineDir(): string {
  const dir = process.env['TESTING_ENGINE_DIR'] ?? join(process.env['REPOS_DIR'] ?? '', 'testing.nvim');
  if (!existsSync(join(dir, 'scripts', 'testing.lua'))) {
    throw new Error(`no testing.nvim checkout at ${dir}: set TESTING_ENGINE_DIR`);
  }
  return dir;
}

/** What an attacker could write into the output of a test: markup, a script link, reordering characters, length. */
// Made from their code points: the characters themselves are never in a source file (tools/check-control-chars.py).
const RLO = String.fromCodePoint(0x202e);
const PDF = String.fromCodePoint(0x202c);
export const HOSTILE_MESSAGE = `<img src=x onerror=window.__xss=1> javascript:window.__xss=2 ${RLO}txt.exe${PDF}`;

/** The one test sheet of alpha.nvim: two steps in the child editor, the second looks at what the first set. */
export const SMOKE_SHEET = [
  'return {',
  '  id = "alpha.smoke",',
  '  title = "alpha smoke",',
  '  engine = "rpc",',
  '  steps = {',
  '    { lua = "vim.g.alpha_smoke = 1", note = "set the value" },',
  '    { expect = "vim.g.alpha_smoke == 1", note = "the value holds" },',
  '  },',
  '}',
].join('\n');

/** A sheet with a question: the stepped run stops at the question until a person answers (the popover of Step.svelte). */
export const ASK_SHEET = [
  'return {',
  '  id = "alpha.ask",',
  '  title = "alpha ask",',
  '  engine = "rpc",',
  '  steps = {',
  '    { ask = "Does the value look right?", note = "look at it" },',
  '  },',
  '}',
].join('\n');

/**
 * A test case of alpha.nvim for a run from the editor: rpc, its child editor unseen; the second step looks at what the
 * first set, the third fails on purpose (a red step with its message).
 */
export const COUNT_CASE = {
  schema: 'testing-case/1',
  kind: 'case',
  id: 'count',
  title: 'count',
  engine: 'rpc',
  steps: [
    { lua: 'vim.g.alpha_count = 1', note: 'set the value' },
    { expect: 'vim.g.alpha_count == 1', note: 'the value holds' },
    { expect: 'vim.g.alpha_count == 2', note: 'fails on purpose' },
  ],
};

/** A green test case of alpha.nvim, for the run of an execution list: one step that holds. */
export const GREEN_CASE = {
  schema: 'testing-case/1',
  kind: 'case',
  id: 'green',
  title: 'green',
  engine: 'rpc',
  steps: [{ expect: 'true', note: 'holds' }],
};

/** An execution list of alpha.nvim: the green case, then the one that fails. */
export const ALL_LIST = { schema: 'testing-case/1', kind: 'list', id: 'all', title: 'all', cases: ['green', 'count'] };

/** The files of `TESTS/cases` of beta.nvim (from `crates/testcase-core/tests/fixtures`), for the editor. */
export const CASE_FIXTURES = ['login.module.json', 'sign-in.case.json', 'float.case.json', 'smoke.list.json'] as const;

/** The spec of beta.nvim, green as the tests start with it. */
export const BETA_SPEC = ['describe("beta", function()', '  it("holds", function()', '    assert.is_true(true)', '  end)', 'end)'].join('\n');

/** The repositories of the root: a spec file each, and the class each has on the "device" of the tests. */
const REPOS: { name: string; class: string; spec: string }[] = [
  {
    name: 'alpha.nvim',
    class: 'public',
    spec: ['describe("alpha", function()', '  it("adds", function()', '    assert.are.equal(3, 1 + 1)', '  end)', 'end)'].join('\n'),
  },
  {
    name: 'beta.nvim',
    class: 'internal',
    spec: BETA_SPEC,
  },
  {
    name: 'hostile.nvim',
    class: 'public',
    spec: [
      'describe("<svg onload=window.__xss=3>", function()',
      `  it("${RLO}reversed", function()`,
      `    error(${JSON.stringify(HOSTILE_MESSAGE + '\n' + 'x'.repeat(20000))})`,
      '  end)',
      // Two cases of one name: the same id twice in the document.
      '  it("twice", function()',
      '    assert.are.equal("a", "b")',
      '  end)',
      '  it("twice", function()',
      '    assert.are.equal("c", "d")',
      '  end)',
      'end)',
    ].join('\n'),
  },
  {
    name: 'secret.nvim',
    class: 'private',
    spec: ['describe("secret", function()', '  it("is red", function()', '    assert.is_true(false)', '  end)', 'end)'].join('\n'),
  },
];

/**
 * Give a repository below `root` this spec and run it for real into the state of the tests, as a person does in a
 * terminal; red runs end with exit 1. `CI` trusts the root of the temp dir.
 */
export function writeRun(root: string, name: string, spec: string): void {
  const dir = join(root, 'repos', name);
  writeFileSync(join(dir, 'tests', `${name.split('.')[0]}_spec.lua`), `${spec}\n`);
  const script = join(engineDir(), 'scripts', 'testing.lua');
  const state = join(root, 'state');
  try {
    execFileSync('nvim', ['-n', '-i', 'NONE', '--headless', '-u', 'NONE', '-l', script, 'run', '.', '--state-dir', state], {
      cwd: dir,
      // Not in testing.nvim's queue of heavy runs: a run of one spec file of the tests must not wait behind a whole
      // suite of another session on this machine (it did, past the time limit of a test). It counts in the tests'
      // own metrics file, never in the person's.
      env: ownRunEnv({ CI: 'true', TESTING_QUEUE: 'off', TESTING_METRICS_FILE: metricsOf(root) }),
      stdio: 'ignore',
    });
  } catch (error) {
    if ((error as { status?: number }).status !== 1) throw error;
  }
}

/**
 * The metrics file of the heavy runs of the tests (`TESTING_METRICS_FILE`), below their root: the runs of the tests and
 * of their hub count there, never in the file whose cost the person's hub shows.
 */
export function metricsOf(root: string): string {
  return join(root, 'metrics.jsonl');
}

/**
 * The state folder of Neovim for the engine of the tests (`XDG_STATE_HOME`), below their root: what a run given no
 * `--state-dir` keeps stays there, never in the state folder of whoever runs the tests.
 */
export function xdgStateOf(root: string): string {
  return join(root, 'xdg-state');
}

/**
 * Run one test case (or sheet) of a repository below `<root>/repos` with the real engine, as a person does in a
 * terminal, and strict as the hosted CI (`testing sheets run --sheet <id> --strict --result`: a skip is red): the
 * exit code and the document of the run (`testing-sheet-run/1`, its last line). Its results go to the state folder the
 * hub reads (`--state-dir`, its `state_dir`): the hub of the tests has a folder of its own, where a person's hub reads
 * `stdpath('state')`, which a run from a terminal takes without being told.
 */
export function runSheet(dir: string, id: string): { status: number; result: Record<string, unknown> | null; output: string } {
  const script = join(engineDir(), 'scripts', 'testing.lua');
  const args = ['-n', '-i', 'NONE', '--headless', '-u', 'NONE', '-l', script, 'sheets', 'run', '--sheet', id, '--root', dir, '--state-dir', join(dirname(dirname(dir)), 'state'), '--strict', '--result'];
  // the repositories of the tests have no node_modules: without the playwright-core of the UI a browser case would be a
  // skip (a missing prerequisite), never a run
  const env = ownRunEnv({
    CI: 'true',
    TESTING_QUEUE: 'off',
    TESTING_PLAYWRIGHT_DIR: resolve(here, '..'),
    XDG_STATE_HOME: xdgStateOf(dirname(dirname(dir))),
    TESTING_METRICS_FILE: metricsOf(dirname(dirname(dir))),
  });
  const done = spawnSync('nvim', args, { cwd: dir, env, encoding: 'utf8', timeout: 180_000 });
  const output = `${done.stdout ?? ''}${done.stderr ?? ''}`;
  const last = (done.stdout ?? '').trim().split(/\r?\n/).pop() ?? '';
  let result: Record<string, unknown> | null = null;
  try {
    result = JSON.parse(last) as Record<string, unknown>;
  } catch {
    // no document: the output says why
  }
  return { status: done.status ?? -1, result, output };
}

/**
 * git in a repository of the tests, with nothing of the person's settings that could stop it: a name of its own, no
 * signing, no hooks.
 */
export function git(dir: string, ...args: string[]): void {
  const own = ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', '-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${join(dir, '.no-hooks')}`];
  execFileSync('git', [...own, ...args], { cwd: dir, stdio: 'ignore' });
}

export interface Running {
  child: ChildProcess;
  config: string;
  /** Ends the hub, waits for it, and removes its folder in the temp dir (an error if that fails). */
  stop(): Promise<void>;
}

/** The root, the state of real runs, the data classes and the settings of the hub. */
export function prepare(): { root: string; config: string } {
  const root = tempRoot('e2e');
  try {
    return fill(root);
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function fill(root: string): { root: string; config: string } {
  const repos = join(root, 'repos');
  const state = join(root, 'state');
  mkdirSync(state, { recursive: true });
  for (const r of REPOS) {
    const dir = join(repos, r.name);
    mkdirSync(join(dir, 'tests'), { recursive: true });
    writeFileSync(join(dir, '.testing.lua'), 'return {}\n');
    writeRun(root, r.name, r.spec);
  }
  // A test sheet of alpha.nvim, for the stepped run from the page: an rpc sheet, its child editor unseen.
  const sheets = join(repos, 'alpha.nvim', 'TESTS', 'sheets');
  mkdirSync(sheets, { recursive: true });
  writeFileSync(join(repos, 'alpha.nvim', 'TESTS', 'minimal_init.lua'), '-- the child editor of the sheets of alpha.nvim\n');
  writeFileSync(join(sheets, 'smoke.sheet.lua'), `${SMOKE_SHEET}\n`);
  writeFileSync(join(sheets, 'ask.sheet.lua'), `${ASK_SHEET}\n`);
  // A test case of alpha.nvim, for a run from the editor.
  mkdirSync(join(repos, 'alpha.nvim', 'TESTS', 'cases'), { recursive: true });
  writeFileSync(join(repos, 'alpha.nvim', 'TESTS', 'cases', 'count.case.json'), `${JSON.stringify(COUNT_CASE, null, 2)}\n`);
  writeFileSync(join(repos, 'alpha.nvim', 'TESTS', 'cases', 'green.case.json'), `${JSON.stringify(GREEN_CASE, null, 2)}\n`);
  writeFileSync(join(repos, 'alpha.nvim', 'TESTS', 'cases', 'all.list.json'), `${JSON.stringify(ALL_LIST, null, 2)}\n`);
  // alpha.nvim is a repository of git with its test cases committed (and nothing else of it seen by git): the editor
  // marks a file it writes as not committed, as the engine says (`testing call cases`).
  const alpha = join(repos, 'alpha.nvim');
  writeFileSync(join(alpha, '.gitignore'), '/*\n!/TESTS/\n/TESTS/*\n!/TESTS/cases/\n');
  git(alpha, 'init', '--quiet');
  git(alpha, 'add', 'TESTS/cases');
  git(alpha, 'commit', '--quiet', '-m', 'the test cases');
  // The test cases of beta.nvim for the editor: the examples of the schema, as testing-desktop's core reads them.
  const cases = join(repos, 'beta.nvim', 'TESTS', 'cases');
  mkdirSync(cases, { recursive: true });
  // a browser case of beta.nvim runs in the system's Chrome, as the browser tests themselves do: Playwright's own
  // headless shell is not installed everywhere (the hosted CI has none)
  writeFileSync(join(repos, 'beta.nvim', '.testing.lua'), 'return { sheets = { browser = { channel = "chrome" } } }\n');
  for (const name of CASE_FIXTURES) copyFileSync(join(here, '..', '..', 'crates', 'testcase-core', 'tests', 'fixtures', name), join(cases, name));
  const areas: Record<string, { class: string; repo: string }> = {};
  for (const r of REPOS) areas[r.name] = { class: r.class, repo: r.name };
  writeFileSync(join(root, 'areas.json'), JSON.stringify({ schema: 1, areas }));
  const config = join(root, 'config');
  mkdirSync(config);
  writeFileSync(
    join(config, 'config.json'),
    // `ask_github`: the tests do not depend on a login of `gh` on the machine, and ask no network.
    JSON.stringify({ vault: repos, engine_dir: engineDir(), state_dir: state, areas: join(root, 'areas.json'), ask_github: false }),
  );
  return { root, config };
}

export function env(config: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  // The repositories of the tests are trusted for a stepped run of a sheet: the hub passes the trust on to
  // `testing sheets step`, which reads it as from a terminal. The role of the machine is left as it is.
  const out = ownRunEnv(
    {
      TESTING_DESKTOP_CONFIG_DIR: config,
      TESTING_DESKTOP_PORT: String(port()),
      // the apps of the family (a finding handed to tasks-desktop): a folder of the tests, which is not there, so the
      // hub of the tests finds no tasks-desktop and never starts the one of whoever runs them
      APPKIT_FAMILY_DIR: join(dirname(config), 'family'),
      TESTING_TRUST_ROOTS: join(dirname(config), 'repos'),
      // The list of reviewed commits of the runner guard, for the release assistant: a folder of the tests (it is not
      // there, so the list is empty), never the list of whoever runs them.
      TESTING_RUNNER_ROOT: join(dirname(config), 'runners'),
      // what `testing sheets run` keeps (the last result of each case) is read from the tests' own folder
      XDG_STATE_HOME: xdgStateOf(dirname(config)),
      // the cost the hub shows and where the runs it starts count (it passes the variable on): the tests' own file
      TESTING_METRICS_FILE: metricsOf(dirname(config)),
      // the browser of `testing sheets scan` (cases/scan): the Playwright of this package
      TESTING_PLAYWRIGHT_DIR: resolve(here, '..'),
    },
    base,
  );
  // The places of the settings file, not those of whoever runs the tests.
  delete out['TESTING_DESKTOP_STATE_DIR'];
  delete out['TESTING_DESKTOP_AREAS'];
  delete out['TESTING_REPOS_ROOT'];
  return out;
}

export async function startHub(): Promise<Running & { root: string }> {
  // Something already answers on the port: those tests would run against another hub.
  const taken = await fetch(`${origin()}/api/testing/hello`).then(
    () => true,
    () => false,
  );
  if (taken) throw new Error(`port ${port()} is in use: stop the hub that runs there`);
  const { root, config } = prepare();
  // what the hub writes (stderr: a child the kit ended, an engine that could not answer) goes into its folder; a red test
  // takes it into its results (e2e/hublog.ts), the folder itself goes with the run
  const log = openSync(hubLog(root), 'a');
  let child: ChildProcess;
  try {
    child = spawn(exe(), ['serve'], { env: env(config), stdio: ['ignore', log, log] });
  } finally {
    closeSync(log);
  }
  const stop = async (): Promise<void> => {
    await stopChild(child);
    await removeTree(root);
  };
  try {
    await waitUntilReady(config);
  } catch (error) {
    return failAfterCleanup(error, stop);
  }
  return { child, config, root, stop };
}

/** Is the binary the one of the current build of the interface? */
export async function assertFreshBinary(): Promise<void> {
  const dist = join(repo, 'ui', 'dist', 'index.html');
  if (!existsSync(dist)) throw new Error('ui/dist is not built: run `pnpm build` and `cargo build`');
  const served = await (await fetch(`${origin()}/`)).text();
  if (served.trim() !== readFileSync(dist, 'utf8').trim()) {
    throw new Error('the hub binary holds an older interface: run `cargo build` after `pnpm build`');
  }
}

/** Waits until the hub answers with a ready engine, has written `hub.json` and serves the current build. */
async function waitUntilReady(config: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const r = await fetch(`${origin()}/api/testing/hello`);
      if (r.ok) {
        const doc = (await r.json()) as { engine: { ready: boolean; problem: string | null } };
        if (doc.engine.ready) break;
        throw new Error(`the engine is not ready (${doc.engine.problem}): set TESTING_ENGINE_DIR`);
      }
    } catch (error) {
      if (Date.now() > deadline || (error instanceof Error && error.message.includes('engine'))) throw error;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  while (!existsSync(join(config, 'hub.json'))) {
    if (Date.now() > deadline) throw new Error('the hub answers but wrote no hub.json');
    await new Promise((r) => setTimeout(r, 100));
  }
  await assertFreshBinary();
}

/** What `appkit-web/e2e-node` needs of this app's hub for the pairing. */
const target = (): HubTarget => ({ exe: exe(), env, origin: origin() });

/** A pairing link, as `testing-desktop link` prints it. */
export const pairingLink = (config: string): string => pairing(config, target());

/** A session token, got the way the page gets one. The hub allows few exchanges a minute: the tests share one. */
export const sessionToken = (config: string): Promise<string> => token(config, target());
