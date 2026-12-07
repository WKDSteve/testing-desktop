// The app "hub" of the test sheets (.testing.lua): a testing-hub of the run on an empty machine, started the way
// ui/e2e/hub.ts starts one (the real binary, the real engine), with nothing of the person's settings, repositories or
// runs. Prints the pairing link on its stdout once the engine answers, and ends the hub when its stdin closes.
//   node tools/sheet-hub.mjs <folder of the run> <port> [fixture|release]
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const [folder, port, mode] = process.argv.slice(2);
if (!folder || !/^\d+$/.test(port ?? '') || (mode !== undefined && mode !== 'fixture' && mode !== 'release')) {
  console.error('usage: node tools/sheet-hub.mjs <folder of the run> <port> [fixture|release]');
  process.exit(2);
}

const exe = resolve('target', 'debug', process.platform === 'win32' ? 'testing-hub.exe' : 'testing-hub');
const engine = [process.env.TESTING_ENGINE_DIR, resolve('.deps', 'testing.nvim'), join(process.env.REPOS_DIR ?? '', 'testing.nvim')].find(
  (dir) => dir && existsSync(join(dir, 'scripts', 'testing.lua')),
);
if (!engine) {
  console.error('no testing.nvim checkout: set TESTING_ENGINE_DIR');
  process.exit(2);
}

// An empty machine: no repository, no run, no area. With `fixture` (the app "hub-fixture"): two repositories with a
// real run each, as ui/e2e/hub.ts makes them, so the page has a history, a run with its files and a sheet to step
// through (alpha.nvim: red, a sheet that asks; beta.nvim: green, with test cases for the editor).
const config = join(folder, 'config');
const state = join(folder, 'state');
// The heavy runs of the fixture and of the hub count in a file of the run (the hub reads it for the cost of the runs and
// passes it on to the runs it starts), never in the person's.
const metrics = join(folder, 'metrics.jsonl');
const repos = join(folder, 'repos');
for (const dir of [config, state, repos]) mkdirSync(dir, { recursive: true });
const areas = {};
if (mode === 'fixture') {
  const script = join(engine, 'scripts', 'testing.lua');
  const fixture = [
    { name: 'alpha.nvim', class: 'public', spec: 'describe("alpha", function()\n  it("adds", function()\n    assert.are.equal(3, 1 + 1)\n  end)\nend)\n' },
    { name: 'beta.nvim', class: 'internal', spec: 'describe("beta", function()\n  it("holds", function()\n    assert.is_true(true)\n  end)\nend)\n' },
  ];
  for (const r of fixture) {
    const dir = join(repos, r.name);
    mkdirSync(join(dir, 'tests'), { recursive: true });
    writeFileSync(join(dir, '.testing.lua'), 'return {}\n');
    writeFileSync(join(dir, 'tests', `${r.name.split('.')[0]}_spec.lua`), r.spec);
    // a real run into the state of the run; a red one ends with exit 1. `CI` trusts the root of the temp dir, and the
    // run does not wait behind the heavy runs of other sessions on this machine.
    const run = spawnSync('nvim', ['-n', '-i', 'NONE', '--headless', '-u', 'NONE', '-l', script, 'run', '.', '--state-dir', state], {
      cwd: dir,
      env: { ...process.env, CI: 'true', TESTING_QUEUE: 'off', TESTING_METRICS_FILE: metrics },
      stdio: 'ignore',
    });
    if (run.status !== 0 && run.status !== 1) {
      console.error(`the run of ${r.name} failed (${run.status ?? run.error})`);
      process.exit(1);
    }
    areas[r.name] = { class: r.class, repo: r.name };
  }
  const sheets = join(repos, 'alpha.nvim', 'TESTS', 'sheets');
  mkdirSync(sheets, { recursive: true });
  writeFileSync(join(repos, 'alpha.nvim', 'TESTS', 'minimal_init.lua'), '-- the child editor of the sheets of alpha.nvim\n');
  writeFileSync(
    join(sheets, 'ask.sheet.lua'),
    'return {\n  id = "alpha.ask",\n  title = "alpha ask",\n  engine = "rpc",\n  steps = {\n    { ask = "Does the value look right?", note = "look at it" },\n  },\n}\n',
  );
}
if (mode === 'fixture') {
  // the test cases of beta.nvim for the editor: the examples of the schema, as ui/e2e/hub.ts puts them there
  const cases = join(repos, 'beta.nvim', 'TESTS', 'cases');
  mkdirSync(cases, { recursive: true });
  for (const name of ['login.module.json', 'sign-in.case.json', 'float.case.json', 'smoke.list.json']) {
    copyFileSync(resolve('crates', 'testcase-core', 'tests', 'fixtures', name), join(cases, name));
  }
  // beta.nvim is a repository of git without a commit in which git sees float.case.json alone: the engine
  // (`testing call cases`) names it as new, and the tree marks it as not committed. Every other file is ignored, as
  // a committed one reads.
  const beta = join(repos, 'beta.nvim');
  writeFileSync(join(beta, '.gitignore'), '/*\n!/TESTS/\n/TESTS/*\n!/TESTS/cases/\n/TESTS/cases/*\n!/TESTS/cases/float.case.json\n');
  const init = spawnSync('git', ['init', '--quiet'], { cwd: beta, stdio: 'ignore' });
  if (init.status !== 0) {
    console.error(`git init of beta.nvim failed (${init.status ?? init.error})`);
    process.exit(1);
  }
}
// With `release` (the app "hub-release"): the steps of the release assistant (`testing ci release`) need GitHub and
// write the list of reviewed commits, so the engine of the hub is a checkout of its own whose script hands `ci
// release` to the stand-in of the Rust tests (crates/testing-hub/tests/fixtures/fake-release.lua: two repositories,
// their commits, a review aid, a release with one re-run) and everything else to the real engine. The stand-in keeps
// what it was asked in a folder of the run; the hub passes no variable of its own on to it, so the script names it.
let engineDir = engine;
if (mode === 'release') {
  const asked = join(folder, 'release');
  const scripts = join(folder, 'engine', 'testing.nvim', 'scripts');
  for (const dir of [asked, scripts]) mkdirSync(dir, { recursive: true });
  const lua = (path) => JSON.stringify(path.replaceAll('\\', '/'));
  writeFileSync(
    join(scripts, 'testing.lua'),
    [
      '-- the engine of the hub of the release sheet (tools/sheet-hub.mjs release): `ci release` is the stand-in\'s',
      `vim.env.FAKE_RELEASE_DIR = ${lua(asked)}`,
      'local a = _G.arg or {}',
      'if a[1] == "ci" and a[2] == "release" then',
      `  dofile(${lua(resolve('crates', 'testing-hub', 'tests', 'fixtures', 'fake-release.lua'))})`,
      'else',
      `  dofile(${lua(join(engine, 'scripts', 'testing.lua'))})`,
      'end',
      '',
    ].join('\n'),
  );
  engineDir = join(folder, 'engine', 'testing.nvim');
  // the page is ready only once the fleet is read, and the engine reads no fleet without a repository: one, with
  // nothing run
  mkdirSync(join(repos, 'alpha.nvim'), { recursive: true });
  writeFileSync(join(repos, 'alpha.nvim', '.testing.lua'), 'return {}\n');
  areas['alpha.nvim'] = { class: 'public', repo: 'alpha.nvim' };
}
writeFileSync(join(folder, 'areas.json'), JSON.stringify({ schema: 1, areas }));
writeFileSync(
  join(config, 'config.json'),
  JSON.stringify({ vault: repos, engine_dir: engineDir, state_dir: state, areas: join(folder, 'areas.json'), ask_github: false }),
);

const env = {
  ...process.env,
  TESTING_DESKTOP_CONFIG_DIR: config,
  TESTING_DESKTOP_PORT: port,
  TESTING_RUNNER_ROOT: join(folder, 'runners'),
  TESTING_METRICS_FILE: metrics,
};
for (const name of ['TESTING_DESKTOP_STATE_DIR', 'TESTING_DESKTOP_AREAS', 'TESTING_REPOS_ROOT']) delete env[name];
// lib.nvim is looked for next to the engine's checkout: the one of the release sheet has none beside it
const lib = join(dirname(engine), 'lib.nvim');
if (mode === 'release' && !env.LIB_NVIM_DIR && !env.LIB_NVIM_PATH && existsSync(lib)) env.LIB_NVIM_DIR = lib;
// The repositories of the fixture are trusted for a stepped run of a sheet (the hub passes the trust on to `testing
// sheets step`), as ui/e2e/hub.ts does; nothing else of the machine is.
if (mode === 'fixture') env.TESTING_TRUST_ROOTS = repos;

const hub = spawn(exe, ['serve'], { env, stdio: 'ignore' });
const stop = () => {
  hub.kill();
  process.exit(0);
};
process.stdin.on('end', stop);
process.stdin.resume();
hub.on('exit', (code) => process.exit(code ?? 1));

const deadline = Date.now() + 30_000;
for (;;) {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/api/testing/hello`);
    if (answer.ok && (await answer.json()).engine.ready) break;
  } catch {
    // not up yet
  }
  if (Date.now() > deadline) {
    console.error('the hub did not get ready');
    hub.kill();
    process.exit(1);
  }
  await new Promise((resolveWait) => setTimeout(resolveWait, 200));
}
const link = spawnSync(exe, ['link'], { env, encoding: 'utf8' }).stdout.trim();
console.log(link);
