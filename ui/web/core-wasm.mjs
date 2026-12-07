// Builds the core of the test case editor as WebAssembly (crates/testcase-wasm) for the web variant.
//
//   node web/core-wasm.mjs            (from ui/; prints the file and its size)
//
// Cargo builds it with the profile `wasm` of the workspace (built for size) for the target wasm32-unknown-unknown,
// which has to be installed: `rustup target add wasm32-unknown-unknown`. pack.mjs puts the bytes into the page as the
// part `core`; src/web/core.ts starts it there.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const TARGET = 'wasm32-unknown-unknown';

/** Where cargo puts the module. */
export function coreWasmPath() {
  const target = process.env.CARGO_TARGET_DIR ? resolve(process.env.CARGO_TARGET_DIR) : join(repoRoot, 'target');
  return join(target, TARGET, 'wasm', 'testcase_wasm.wasm');
}

/** Build the module (cargo builds nothing when nothing changed) and give its bytes. */
export function buildCoreWasm() {
  try {
    execFileSync('cargo', ['build', '--locked', '-p', 'testcase-wasm', '--target', TARGET, '--profile', 'wasm'], {
      cwd: repoRoot,
      stdio: ['ignore', 'inherit', 'inherit'],
    });
  } catch (e) {
    throw new Error(`the core as WebAssembly did not build (is the target there? rustup target add ${TARGET}): ${e.message}`);
  }
  return readFileSync(coreWasmPath());
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bytes = buildCoreWasm();
  console.log(`${coreWasmPath()} (${bytes.length} bytes)`);
}
