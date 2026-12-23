#!/usr/bin/env node
// Publishes the built page into a clone of testing-web (the step "Publish to testing-web" of .github/workflows/web.yml):
//
//   node tools/web-publish.mjs --clone=<dir> --page=ui/dist-web/testing.html \
//     --sha=<full id> --ref=<branch> [--no-push]
//
// It copies the page (and the notices, when given), writes SHA256SUMS of every page, and commits and pushes when that changed
// anything; a page that did not change is not committed again.
//
// The built page carries a character the global pre-commit hook of the runner refuses in an added line (FALLEN-01 of
// the maintainer's rules): a byte order mark that the minifier writes as itself (the whitespace list of the Svelte
// runtime; run 51421218568 went red on `testing.html:956: byte order mark inside the file`). It is meant and cannot be
// written differently, so the clone keeps `testing.html control-chars` in its .gitattributes: the way the hook names for
// a file that holds such characters on purpose. Not `ALLOW_CONTROL_CHARS=1`, which would let every file of the commit
// pass, and never `--no-verify`. The notices are optional (testing-web holds none).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ATTRIBUTE = "testing.html control-chars";

function parse(argv) {
  const out = { push: true };
  for (const arg of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!m) throw new Error(`unknown argument: ${arg}`);
    if (m[1] === "no-push") out.push = false;
    else if (["clone", "page", "notices", "sha", "ref"].includes(m[1]) && m[2]) out[m[1]] = m[2];
    else throw new Error(`unknown argument: ${arg}`);
  }
  for (const key of ["clone", "page", "sha", "ref"]) if (!out[key]) throw new Error(`missing --${key}=`);
  return out;
}

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (run.error) throw run.error;
  return run;
}

function must(cwd, ...args) {
  const run = git(cwd, ...args);
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed (${run.status}):\n${run.stderr}${run.stdout}`);
  return run.stdout;
}

/** The .gitattributes text with the attribute of the page, the rest kept as it was (true when it changed). */
export function withAttribute(text) {
  const lines = text.split(/\r?\n/);
  if (lines.some((l) => l.trim() === ATTRIBUTE)) return { text, changed: false };
  const base = text === "" || text.endsWith("\n") ? text : `${text}\n`;
  return { text: `${base}${ATTRIBUTE}\n`, changed: true };
}

/** SHA256SUMS of the pages of `dir`, as `sha256sum *.html` writes it on the runner (binary mode, sorted by name). */
export function sums(dir) {
  return readdirSync(dir)
    .filter((n) => n.endsWith(".html"))
    .sort()
    .map((n) => `${createHash("sha256").update(readFileSync(join(dir, n))).digest("hex")} *${n}\n`)
    .join("");
}

export function publish(o) {
  copyFileSync(o.page, join(o.clone, "testing.html"));
  if (o.notices) copyFileSync(o.notices, join(o.clone, "THIRD-PARTY-NOTICES.md"));
  const attributes = join(o.clone, ".gitattributes");
  const kept = withAttribute(existsSync(attributes) ? readFileSync(attributes, "utf8") : "");
  if (kept.changed) writeFileSync(attributes, kept.text);
  writeFileSync(join(o.clone, "SHA256SUMS"), sums(o.clone));
  must(o.clone, "add", "--", ".gitattributes", "testing.html", "SHA256SUMS");
  if (o.notices) must(o.clone, "add", "--", "THIRD-PARTY-NOTICES.md");
  if (git(o.clone, "diff", "--cached", "--quiet").status === 0) return "same";
  must(o.clone, "commit", "--quiet", "-m", `testing.html, built from testing-desktop@${o.sha} (${o.ref})`);
  if (o.push !== false) must(o.clone, "push", "--quiet", "origin", "HEAD");
  return "published";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const result = publish(parse(process.argv.slice(2)));
    console.log(result === "same" ? "testing.html is the same as the published one" : "published");
  } catch (e) {
    console.error(`web-publish: ${e.message}`);
    process.exit(1);
  }
}
