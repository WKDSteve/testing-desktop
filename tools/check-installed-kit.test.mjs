// Tests of tools/check-installed-kit.mjs:  node --test "tools/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { differences, kitCommits } from "./check-installed-kit.mjs";

const A = "126a5a5a28ffd4c13dd6c4079d96d9e651aee214";
const B = "08a7443000000000000000000000000000000000";
const lock = (ui, web) =>
  [
    `  appkit-ui@https://codeload.github.com/WKDSteve/appkit/tar.gz/${ui}#path:ui-kit:`,
    `  appkit-ui@https://codeload.github.com/WKDSteve/appkit/tar.gz/${ui}#path:ui-kit(svelte@5.57.1):`,
    `  appkit-web@https://codeload.github.com/WKDSteve/appkit/tar.gz/${web}#path:web-kit:`,
  ].join("\n");

test("reads the commit of each package of the kit", () => {
  assert.deepEqual(kitCommits(lock(A, B)), { "appkit-ui": A, "appkit-web": B });
});

test("is quiet when the installed kit is the one of the lockfile", () => {
  assert.deepEqual(differences(lock(A, A), lock(A, A)), []);
});

test("names the package that is installed at another commit (a pull raised the pin)", () => {
  assert.deepEqual(differences(lock(A, A), lock(B, A)), [
    `appkit-ui is installed at ${B.slice(0, 7)}, the lockfile names ${A.slice(0, 7)}`,
  ]);
});

test("says the kit is not installed when node_modules has no lockfile", () => {
  assert.equal(differences(lock(A, A), null).length, 2);
});

/** The script on a ui folder with these lockfiles; `installed` null: node_modules has none. */
function run(lockText, installed) {
  const ui = mkdtempSync(join(tmpdir(), "installed-kit-"));
  try {
    writeFileSync(join(ui, "pnpm-lock.yaml"), lockText);
    if (installed !== null) {
      mkdirSync(join(ui, "node_modules", ".pnpm"), { recursive: true });
      writeFileSync(join(ui, "node_modules", ".pnpm", "lock.yaml"), installed);
    }
    const script = fileURLToPath(new URL("./check-installed-kit.mjs", import.meta.url));
    return spawnSync(process.execPath, [script, ui], { encoding: "utf8" });
  } finally {
    rmSync(ui, { recursive: true, force: true });
  }
}

test("fails on a lockfile without a single package of the kit, instead of checking nothing", () => {
  const other = "  appkit-ui@https://example.invalid/appkit.tar.gz#path:ui-kit:";
  for (const installed of [other, null]) {
    const got = run(other, installed);
    assert.equal(got.status, 1);
    assert.match(got.stderr, /names no package of the kit/);
    assert.doesNotMatch(got.stderr, /pnpm install/);
  }
});

test("names the pnpm version as a cause when node_modules has no lockfile", () => {
  const got = run(lock(A, A), null);
  assert.equal(got.status, 1);
  assert.match(got.stderr, /pnpm version does not write it/);
});

test("exits 0 when the installed kit is the one of the lockfile", () => {
  assert.equal(run(lock(A, A), lock(A, A)).status, 0);
});
