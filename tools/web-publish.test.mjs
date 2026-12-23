// Tests of tools/web-publish.mjs:  node --test "tools/*.test.mjs"
//
// Against a local testing-web (a bare origin and its clone) whose pre-commit hook refuses a byte order mark inside
// testing.html unless the file has the attribute `control-chars`, as the global hook of the runner does (run 49718999226
// went red there on the built page).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { ATTRIBUTE, publish, sums, withAttribute } from "./web-publish.mjs";

const roots = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(run.status, 0, `git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

// the refusal of the global hook, cut down to the one character of the test
const HOOK = `#!/bin/sh
bom="$(printf '\\357\\273\\277')"
if git diff --cached --name-only | grep -qx testing.html && git show :testing.html | LC_ALL=C grep -q "$bom"; then
  case "$(git check-attr control-chars -- testing.html)" in
    *": set" | *": allow") ;;
    *) echo "pre-commit: testing.html: byte order mark inside the file" >&2; exit 1 ;;
  esac
fi
`;

let root, origin, clone, page, notices;

function setup({ attributes } = {}) {
  root = mkdtempSync(join(tmpdir(), "testing-desktop-web-publish-"));
  roots.push(root);
  origin = join(root, "origin.git");
  clone = join(root, "clone");
  const hooks = join(root, "hooks");
  mkdirSync(hooks);
  writeFileSync(join(hooks, "pre-commit"), HOOK);
  chmodSync(join(hooks, "pre-commit"), 0o755);
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  git(root, "clone", "--quiet", origin, clone);
  for (const [k, v] of [
    ["user.email", "test@example.invalid"],
    ["user.name", "test"],
    ["commit.gpgsign", "false"],
    ["core.hooksPath", hooks],
  ])
    git(clone, "config", k, v);
  writeFileSync(join(clone, "README.md"), "testing-web\n");
  if (attributes !== undefined) writeFileSync(join(clone, ".gitattributes"), attributes);
  git(clone, "add", "--", ".");
  git(clone, "commit", "--quiet", "-m", "start");
  git(clone, "push", "--quiet", "origin", "HEAD");
  page = join(root, "testing.html");
  notices = join(root, "NOTICES.md");
  // a BOM inside the file, as the Svelte runtime and the CSV export leave it in the build
  writeFileSync(page, "<!doctype html>\n<script>const ws = `\\r\\f \uFEFF`;</script>\n");
  writeFileSync(notices, "notices\n");
}

const options = (extra = {}) => ({ clone, page, notices, sha: "a".repeat(40), ref: "main", ...extra });

beforeEach(() => setup());

test("the hook of the test refuses the page without the attribute (else the next test proves nothing)", () => {
  writeFileSync(join(clone, "testing.html"), readFileSync(page));
  git(clone, "add", "--", "testing.html");
  const run = spawnSync("git", ["commit", "--quiet", "-m", "x"], { cwd: clone, encoding: "utf8" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /byte order mark/);
});

test("a page with a byte order mark is published: the clone keeps the attribute, origin gets the commit", () => {
  assert.equal(publish(options()), "published");
  const tip = git(origin, "log", "-1", "--format=%s", "main");
  assert.equal(tip, `testing.html, built from testing-desktop@${"a".repeat(40)} (main)`);
  assert.equal(git(origin, "show", "main:.gitattributes"), ATTRIBUTE);
  assert.deepEqual(Buffer.from(git(origin, "show", "main:testing.html") + "\n"), readFileSync(page));
  assert.equal(git(origin, "show", "main:THIRD-PARTY-NOTICES.md"), "notices");
  assert.match(git(origin, "show", "main:SHA256SUMS"), /^[0-9a-f]{64} \*testing\.html$/);
});

test("without notices the page and its sums are published, and no notices file appears", () => {
  assert.equal(publish(options({ notices: undefined })), "published");
  assert.equal(git(origin, "show", "main:.gitattributes"), ATTRIBUTE);
  assert.equal(git(origin, "ls-tree", "--name-only", "main").includes("THIRD-PARTY-NOTICES.md"), false);
});

test("the same page again is not committed again", () => {
  assert.equal(publish(options()), "published");
  const tip = git(origin, "rev-parse", "main");
  assert.equal(publish(options()), "same");
  assert.equal(git(origin, "rev-parse", "main"), tip);
});

test("the attributes testing-web has are kept, and the line is not written twice", () => {
  setup({ attributes: "*.html -text\nSHA256SUMS -text\n*.cmd text eol=crlf\n" });
  assert.equal(publish(options()), "published");
  assert.equal(git(origin, "show", "main:.gitattributes"), `*.html -text\nSHA256SUMS -text\n*.cmd text eol=crlf\n${ATTRIBUTE}`);
  assert.deepEqual(withAttribute(`a\n${ATTRIBUTE}\n`), { text: `a\n${ATTRIBUTE}\n`, changed: false });
  assert.deepEqual(withAttribute("a"), { text: `a\n${ATTRIBUTE}\n`, changed: true });
});

test("SHA256SUMS: every page of the clone, sorted, as sha256sum writes it in binary mode", () => {
  const dir = join(root, "sums");
  mkdirSync(dir);
  writeFileSync(join(dir, "testing.html"), "b");
  writeFileSync(join(dir, "engine-check.html"), "a");
  writeFileSync(join(dir, "README.md"), "c");
  assert.equal(
    sums(dir),
    "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb *engine-check.html\n" +
      "3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d *testing.html\n",
  );
});
