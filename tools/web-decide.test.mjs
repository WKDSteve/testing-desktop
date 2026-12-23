// Tests of tools/web-decide.mjs:  node --test "tools/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { decide, newestGreen } from "./web-decide.mjs";

let repo;
const ids = {};

function git(...args) {
  const run = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

function commit(name, file, text) {
  mkdirSync(join(repo, file, ".."), { recursive: true });
  writeFileSync(join(repo, file), text);
  git("add", "--", file);
  git("commit", "--quiet", "--no-verify", "-m", name);
  ids[name] = git("rev-parse", "HEAD");
}

const built = (name, length = 40) => `testing.html, built from testing-desktop@${ids[name].slice(0, length)} (main)`;

before(() => {
  repo = mkdtempSync(join(tmpdir(), "testing-desktop-web-decide-"));
  git("init", "--quiet", "--initial-branch=main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "test");
  git("config", "commit.gpgsign", "false");
  commit("base", "ui/a.ts", "1");
  commit("page", "ui/a.ts", "2");
  commit("docs", "README.md", "readme");
  commit("rust", "crates/x.rs", "fn main() {}");
  commit("lock", "Cargo.lock", "# lock");
  commit("logo", "assets/icons/x.svg", "<svg/>");
  git("checkout", "--quiet", "-b", "side", ids.base);
  commit("side", "ui/b.ts", "side");
  git("checkout", "--quiet", "main");
});

after(() => rmSync(repo, { recursive: true, force: true }));

test("publishes a newer commit that changes the page, the core or the lock the core is built with", () => {
  assert.equal(decide(repo, ids.page, built("base")).go, true);
  assert.equal(decide(repo, ids.rust, built("docs")).go, true);
  assert.equal(decide(repo, ids.lock, built("rust")).go, true);
});

test("does not publish the same commit, or one the published commit already has", () => {
  assert.equal(decide(repo, ids.page, built("page")).go, false);
  assert.equal(decide(repo, ids.base, built("page", 7)).go, false);
});

test("does not publish a newer commit that changes nothing of the page", () => {
  // Only a README and an icon changed since the published page.
  const { go, why } = decide(repo, ids.logo, built("lock"));
  assert.equal(go, false);
  assert.match(why, /nothing of ui, crates, Cargo.toml, Cargo.lock changed/);
  assert.equal(decide(repo, ids.docs, built("page")).go, false);
});

test("publishes when the page came from a branch off the line, or from a commit not known here", () => {
  assert.equal(decide(repo, ids.lock, built("side")).go, true);
  assert.equal(decide(repo, ids.page, "Initial commit").go, true);
  assert.equal(decide(repo, ids.page, `testing.html, built from testing-desktop@${"f".repeat(40)} (main)`).go, true);
});

test("a commit that is not there is an error, not a quiet stop", () => {
  assert.throws(() => decide(repo, "0".repeat(40), built("page")), /no commit/);
});

test("builds the newest green commit that has the run's commit, whichever waiting run is left", () => {
  // The web run of "page" waited and was replaced by that of the older "base" (its CI ended later): base's run
  // builds the newest green state, in any order of the list, and passes over red, unknown and side commits.
  const greens = [ids.base, ids.side, "f".repeat(40), ids.page, ids.docs];
  assert.equal(newestGreen(repo, ids.base, greens), ids.docs);
  assert.equal(newestGreen(repo, ids.base, [...greens].reverse()), ids.docs);
  assert.equal(decide(repo, newestGreen(repo, ids.base, greens), built("base")).go, true);
  // Nothing green ahead of it: the run's own commit.
  assert.equal(newestGreen(repo, ids.logo, greens), ids.logo);
  assert.equal(newestGreen(repo, ids.page, []), ids.page);
});

test("the CLI prints the commit it decided on", () => {
  const run = spawnSync(process.execPath, [join(import.meta.dirname, "web-decide.mjs"), `--repo=${repo}`, `--sha=${ids.base}`,
    `--green=${ids.page},${ids.docs}`, `--subject=${built("base")}`], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, `sha=${ids.docs}\ngo=true\n`);
});
