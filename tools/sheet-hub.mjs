// The app "hub" of the test sheets (.testing.lua): a testing-hub of the run on an empty machine, started the way
// ui/e2e/hub.ts starts one (the real binary, the real engine), with nothing of the person's settings, repositories or
// runs. Prints the pairing link on its stdout once the engine answers, and ends the hub when its stdin closes.
//   node tools/sheet-hub.mjs <folder of the run> <port> [fixture|live|release|usage]
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const [folder, port, mode] = process.argv.slice(2);
if (!folder || !/^\d+$/.test(port ?? '') || (mode !== undefined && !['fixture', 'live', 'release', 'usage'].includes(mode))) {
  console.error('usage: node tools/sheet-hub.mjs <folder of the run> <port> [fixture|live|release|usage]');
  process.exit(2);
}

// The debug build where the build step of the app put it: `cargo build` honours CARGO_TARGET_DIR (relative to the
// folder it runs in, the root), as ui/e2e/exe.ts finds it for the browser tests
const target = process.env.CARGO_TARGET_DIR || process.env.CARGO_BUILD_TARGET_DIR || 'target';
const exe = resolve(target, 'debug', process.platform === 'win32' ? 'testing-hub.exe' : 'testing-hub');
const engine = [process.env.TESTING_ENGINE_DIR, resolve('.deps', 'testing.nvim'), join(process.env.REPOS_DIR ?? '', 'testing.nvim')].find(
  (dir) => dir && existsSync(join(dir, 'scripts', 'testing.lua')),
);
if (!engine) {
  console.error('no testing.nvim checkout: set TESTING_ENGINE_DIR');
  process.exit(2);
}

// An empty machine: no repository, no run, no area. With `fixture` (the app "hub-fixture"): two repositories with a
// real run each, as ui/e2e/hub.ts makes them, so the page has a history, a run with its files and a sheet to step
// through (alpha.nvim: red, a sheet that asks; beta.nvim: green, with test cases for the editor). With `live` (the app
// "hub-live") the same, and a run from outside once the page started one: see the end of this file.
const seeded = mode === 'fixture' || mode === 'live';
const config = join(folder, 'config');
const state = join(folder, 'state');
// The heavy runs of the fixture and of the hub count in a file of the run (the hub reads it for the cost of the runs and
// passes it on to the runs it starts), never in the person's.
const metrics = join(folder, 'metrics.jsonl');
const repos = join(folder, 'repos');
// The temp folder and the state folder of the hub and of the runs it starts. The engine queues a heavy run (a suite
// started from the page) behind any other on the machine, through a lock file in the state folder
// (`$XDG_STATE_HOME/testing`, else `~/.local/state/testing`; testing.nvim `testing.queue`, `M.state_home`), and the
// hub passes neither `TESTING_QUEUE` nor `CI` on, only `TEMP`/`TMP` and `XDG_STATE_HOME`. With the person's state
// folder a run of the page waits behind a `ci commit` of another session and the sheet runs out of time
// (live-results, step 11); a job of ci.yml runs on a hosted runner, a machine of its own with nobody else's runs.
// The engine passes over a state folder below the temp folder (the throwaway one of a fleet's test.sh) and one below
// `%LOCALAPPDATA%`, where the folder of this run lies on Windows (`%LOCALAPPDATA%\Temp`), and takes the person's
// instead. So the state folder lies in the build folder, one per port, empty at the start.
const tmp = join(folder, 'tmp');
const stateHome = resolve(target, 'sheet-hub', port, 'state-home');
rmSync(stateHome, { recursive: true, force: true });
for (const dir of [config, state, repos, tmp, stateHome]) mkdirSync(dir, { recursive: true });
const areas = {};
const script = join(engine, 'scripts', 'testing.lua');
// A run of a repository of the fixture as a terminal starts one: a real run into the state of the run, counted in the
// run's metrics file. `CI` trusts the root of the temp dir, and the run does not wait behind the heavy runs of other
// sessions on this machine.
const runArgs = ['-n', '-i', 'NONE', '--headless', '-u', 'NONE', '-l', script, 'run', '.', '--state-dir', state];
const runEnv = { ...process.env, CI: 'true', TESTING_QUEUE: 'off', TESTING_METRICS_FILE: metrics };
// Inside a heavy run (the step `sheets` of `testing ci commit`) the engine marks its children with TESTING_HEAVY_RUN
// (testing.nvim `testing.queue`), and a run so marked writes no line of metrics (`testing.metrics`, `from_env`): it
// counts as part of the outer run. The runs of the fixture and of the hub are runs of their own, counted in the run's
// file; without this the fleet had no cost (the sheets cost and live-results).
delete runEnv.TESTING_HEAVY_RUN;
if (seeded) {
  const fixture = [
    { name: 'alpha.nvim', class: 'public', spec: 'describe("alpha", function()\n  it("adds", function()\n    assert.are.equal(3, 1 + 1)\n  end)\nend)\n' },
    { name: 'beta.nvim', class: 'internal', spec: 'describe("beta", function()\n  it("holds", function()\n    assert.is_true(true)\n  end)\nend)\n' },
  ];
  for (const r of fixture) {
    const dir = join(repos, r.name);
    mkdirSync(join(dir, 'tests'), { recursive: true });
    writeFileSync(join(dir, '.testing.lua'), 'return {}\n');
    writeFileSync(join(dir, 'tests', `${r.name.split('.')[0]}_spec.lua`), r.spec);
    // a red run ends with exit 1
    const run = spawnSync('nvim', runArgs, { cwd: dir, env: runEnv, stdio: 'ignore' });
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
  // a sheet to step through (the sheet testing-desktop.sheet-step): next, until here, a breakpoint and a question
  writeFileSync(
    join(sheets, 'walk.sheet.lua'),
    [
      'return {',
      '  id = "alpha.walk",',
      '  title = "alpha walk",',
      '  engine = "rpc",',
      '  steps = {',
      '    { lua = "vim.g.alpha_walk = 1", note = "set the value to 1" },',
      '    { expect = "vim.g.alpha_walk == 1", note = "the value is 1" },',
      '    { lua = "vim.g.alpha_walk = 2", note = "set the value to 2" },',
      '    { ask = "Is the value 2 now?", note = "look at it" },',
      '    { expect = "vim.g.alpha_walk == 2", note = "the value is 2" },',
      '  },',
      '}',
      '',
    ].join('\n'),
  );
}
if (seeded) {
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
// With `usage` (the app "hub-usage") the same for `call usage`: the counts need docmap.nvim, runtime-analysis.nvim and
// what this machine recorded, so the stand-in answers with the golden document of the pinned engine
// (tests/fixtures/fake-usage.lua). That the real engine takes the question is tests/engine.rs.
let engineDir = engine;
const standIn = {
  release: { command: ['ci', 'release'], script: 'fake-release.lua', folder: 'FAKE_RELEASE_DIR' },
  usage: { command: ['call', 'usage'], script: 'fake-usage.lua', folder: 'FAKE_USAGE_DIR' },
}[mode];
if (standIn) {
  const asked = join(folder, mode);
  const scripts = join(folder, 'engine', 'testing.nvim', 'scripts');
  for (const dir of [asked, scripts]) mkdirSync(dir, { recursive: true });
  const lua = (path) => JSON.stringify(path.replaceAll('\\', '/'));
  writeFileSync(
    join(scripts, 'testing.lua'),
    [
      `-- the engine of the hub of a sheet (tools/sheet-hub.mjs ${mode}): \`${standIn.command.join(' ')}\` is the stand-in's`,
      `vim.env.${standIn.folder} = ${lua(asked)}`,
      'local a = _G.arg or {}',
      `if a[1] == "${standIn.command[0]}" and a[2] == "${standIn.command[1]}" then`,
      `  dofile(${lua(resolve('crates', 'testing-hub', 'tests', 'fixtures', standIn.script))})`,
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
  if (mode === 'usage') {
    copyFileSync(resolve('crates', 'testing-hub', 'tests', 'fixtures', 'golden', 'usage.json'), join(asked, 'doc.json'));
    const at = { file: 'lua/demo/math.lua', line: 12 };
    const finding = { schema: 'testing-finding/1', kind: 'usage', fp: '0131da64ae656bac', title: 'M.mul: no spec names it', class: 'public', repo: 'alpha.nvim', excerpt: 'fixture-here: 100 calls in 4 sessions', where: at };
    writeFileSync(join(asked, 'finding.json'), JSON.stringify(finding));
  }
}
writeFileSync(join(folder, 'areas.json'), JSON.stringify({ schema: 1, areas }));
writeFileSync(
  join(config, 'config.json'),
  JSON.stringify({ vault: repos, engine_dir: engineDir, state_dir: state, areas: join(folder, 'areas.json'), ask_github: false }),
);

const env = {
  ...process.env,
  TEMP: tmp,
  TMP: tmp,
  TMPDIR: tmp,
  XDG_STATE_HOME: stateHome,
  TESTING_DESKTOP_CONFIG_DIR: config,
  // the apps of the family: a folder that is not there, so a sheet never starts the tasks-desktop of this machine
  APPKIT_FAMILY_DIR: join(folder, 'family'),
  TESTING_DESKTOP_PORT: port,
  TESTING_RUNNER_ROOT: join(folder, 'runners'),
  TESTING_METRICS_FILE: metrics,
};
for (const name of ['TESTING_DESKTOP_STATE_DIR', 'TESTING_DESKTOP_AREAS', 'TESTING_REPOS_ROOT', 'TESTING_HEAVY_RUN']) {
  delete env[name];
}
// lib.nvim is looked for next to the engine's checkout: one with a stand-in has none beside it
const lib = join(dirname(engine), 'lib.nvim');
if (standIn && !env.LIB_NVIM_DIR && !env.LIB_NVIM_PATH && existsSync(lib)) env.LIB_NVIM_DIR = lib;
// The repositories of the fixture are trusted for a stepped run of a sheet (the hub passes the trust on to `testing
// sheets step`), as ui/e2e/hub.ts does; nothing else of the machine is.
if (seeded) env.TESTING_TRUST_ROOTS = repos;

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
const newLink = () => spawnSync(exe, ['link'], { env, encoding: 'utf8' }).stdout.trim();
// With `live` a session of this script's own beside the page's, to ask the hub what it shows (below).
const session = mode === 'live' ? await signIn(newLink()) : null;
console.log(newLink());

async function signIn(link) {
  const origin = `http://127.0.0.1:${port}`;
  const answer = await fetch(`${origin}/auth/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ code: link.split('#pair=')[1] ?? '' }),
  });
  if (!answer.ok) {
    console.error(`the hub refused the pairing of sheet-hub: ${answer.status}`);
    hub.kill();
    process.exit(1);
  }
  return (await answer.json()).token;
}

// With `live`: a result that shows on the open page by itself. The two runs of the fixture are in the run's metrics
// file; once the hub itself counts a third (the sheet starts it from the page, after it looked at the page as it was),
// alpha.nvim is fixed and run again from here, as a terminal would run it: nothing of the page asks for it, so only the
// hub's stream can bring the green alpha.nvim to the page. Once, never before the page's own run, and 5 s after the hub
// counts it: the sheet goes back to the overview in that time and sees alpha.nvim still red. The hub's count, not the
// line in the file: the hub reads the fleet anew after a run, on a full machine for 10 s and more, and a run from
// outside in that time was read with it, so the page went from two runs to four and the sheet never saw the third.
if (mode === 'live') {
  const lines = () => (existsSync(metrics) ? readFileSync(metrics, 'utf8').split('\n').filter((l) => l.trim() !== '').length : 0);
  const counted = async () => {
    const answer = await fetch(`http://127.0.0.1:${port}/api/testing/fleet`, { headers: { Authorization: `Bearer ${session}` } });
    return answer.ok ? ((await answer.json()).metrics?.runs ?? 0) : 0;
  };
  // the file first: the hub is not asked before there is something new to count
  while (lines() < 3 || (await counted().catch(() => 0)) < 3) await new Promise((r) => setTimeout(r, 500));
  await new Promise((r) => setTimeout(r, 5000));
  const dir = join(repos, 'alpha.nvim');
  writeFileSync(join(dir, 'tests', 'alpha_spec.lua'), 'describe("alpha", function()\n  it("adds", function()\n    assert.are.equal(2, 1 + 1)\n  end)\nend)\n');
  spawn('nvim', runArgs, { cwd: dir, env: runEnv, stdio: 'ignore' }).on('exit', (code) => {
    if (code !== 0) console.error(`the run of alpha.nvim from outside ended with ${code}`);
  });
}
