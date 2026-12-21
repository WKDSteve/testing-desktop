// Packs the page of the web variant into one file.
//
//   pnpm web:build            (= vite build --mode web, then this)
//   node web/pack.mjs [--dist=<folder of vite build --mode web>] [--out=<folder>]    (from ui/)
//
// In:  dist-web/index.web.html with its one script and its one style.
// Out: <out>/testing.html and <out>/SHA256SUMS. Everything is in the file, with a Content-Security-Policy as a meta tag
//      that forbids every request. The page is opened from disk (file://) and needs no server.
//
// The packing and the check are the kit's (appkit-web/pack). The page carries one part, `core`: the core of the test
// case editor as WebAssembly (web/core-wasm.mjs, started by src/web/core.ts), so its policy is the strict one plus
// `'wasm-unsafe-eval'` (a module compiled from those bytes; still no worker). The build refuses a file whose shell
// loads anything; what the compiled script does at run time is checked by the browser test (e2e-web/), which opens the
// file and counts the requests.

import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assemble as assemblePage, CSP_STRICT, readDist as readKitDist, verifyShell as verifyKitShell, writePage } from 'appkit-web/pack';
import { buildCoreWasm } from './core-wasm.mjs';

const ui = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The strict policy (no request, no worker) with `'wasm-unsafe-eval'` for the core, and Trusted Types: a string reaches
 * no HTML or script sink, the one policy is Svelte's (its templates); the page's own code has no sink.
 */
export const CSP = `${CSP_STRICT.replace("script-src 'unsafe-inline'", "script-src 'unsafe-inline' 'wasm-unsafe-eval'")}; require-trusted-types-for 'script'; trusted-types svelte-trusted-html`;

export const PART_IDS = ['core'];

/** The single file. `parts` maps each id of PART_IDS to its bytes. */
export function assemble({ css, js, parts, build }) {
  return assemblePage({ css, js, partIds: PART_IDS, parts, csp: CSP, title: 'testing', comment: `testing-desktop web variant, build ${build}` });
}

/** What the page without the contents of its scripts and styles may not hold; empty when it is fine. */
export function verifyShell(html) {
  return verifyKitShell(html, { partIds: PART_IDS });
}

/** The script and the style `vite build --mode web` made, found through its index. */
export function readDist(dist) {
  return readKitDist(dist, 'index.web.html');
}

function commit() {
  try {
    return execFileSync('git', ['-C', ui, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function main() {
  const arg = (name, fallback) => {
    const given = process.argv.find((a) => a.startsWith(`--${name}=`));
    return resolve(given ? given.slice(name.length + 3) : fallback);
  };
  const dist = arg('dist', join(ui, 'dist-web'));
  const out = arg('out', dist);
  const { js, css } = readDist(dist);
  const parts = { core: buildCoreWasm() };
  const html = assemble({ css, js, parts, build: commit() });
  const problems = verifyShell(html);
  if (problems.length) {
    for (const p of problems) console.error('pack: ' + p);
    process.exit(1);
  }
  const sha = writePage(out, 'testing.html', html);
  console.log(`${sha}  ${join(out, 'testing.html')} (${html.length} bytes: script ${js.length}, style ${css.length}, core ${parts.core.length})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
