// The core of the test case editor as WebAssembly, started as the page starts it (src/web/core.ts): from the module
// cargo built (web/core-wasm.mjs) and from the part of a packed page. That it says what the hub says is tested in Rust
// (crates/testcase-core/tests/web.rs); here the boundary: requests in, answers out, the memory given back.
//
// The module is built by `node web/core-wasm.mjs` (CI: before the tests). Without it the tests say n/a, except in CI.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allocAt, answerAt, embeddedCore, startCore, type Core } from '../src/web/core';
import { coreWasmPath } from './core-wasm.mjs';
import { assemble } from './pack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, '..', '..', 'crates', 'testcase-core', 'tests', 'fixtures');

const built = existsSync(coreWasmPath());
if (!built && process.env.CI) throw new Error(`${coreWasmPath()} is missing: node web/core-wasm.mjs builds it`);
if (!built) console.log(`n/a  ${coreWasmPath()} is not built (node web/core-wasm.mjs)`);

/** The files of the fixtures folder, name -> text. */
function folder(): Record<string, string> {
  return Object.fromEntries(
    readdirSync(FIXTURES)
      .filter((n) => n.endsWith('.json'))
      .map((n) => [n, readFileSync(join(FIXTURES, n), 'utf8')]),
  );
}

describe('the answer of a call', () => {
  it('is read unsigned: an address with its top bit set is no negative number', () => {
    expect(answerAt((5n << 32n) | 7n)).toEqual({ at: 5, len: 7 });
    // 0x8000_0010 << 32 | 3, as a signed i64 reaches JS
    expect(answerAt(BigInt.asIntN(64, (0x80000010n << 32n) | 3n))).toEqual({ at: 0x80000010, len: 3 });
  });

  it('takes the address of a request unsigned too: alloc gives an i32', () => {
    expect(allocAt(16)).toBe(16);
    // 0x8000_0010 as a signed i32 reaches JS
    expect(allocAt(0x80000010 | 0)).toBe(0x80000010);
  });
});

describe.runIf(built)('the core as WebAssembly', () => {
  const start = (): Promise<Core> => startCore(readFileSync(coreWasmPath()));

  it('reads a case with the modules next to it, and names what is wrong', async () => {
    const core = await start();
    const files = folder();
    const clean = core.call({ op: 'read', file: 'sign-in.case.json', text: files['sign-in.case.json'], files });
    expect(clean).toMatchObject({ refused: null, problems: [], canonical: true });
    expect((clean.doc as { id: string }).id).toBe('sign-in');
    const lonely = core.call({ op: 'read', file: 'sign-in.case.json', text: files['sign-in.case.json'], files: {} });
    expect(lonely.problems).toEqual(expect.arrayContaining([expect.objectContaining({ message: 'no login.module.json' })]));
    const checked = core.call({ op: 'check', file: 'sign-in.case.json', doc: { ...(clean.doc as object), title: 7 }, files });
    expect(checked.problems).toEqual([expect.objectContaining({ at: 'title', field: 'title', step: null })]);
    expect(core.call({ op: 'engines' }).engines).toEqual(expect.arrayContaining(['browser', 'rpc', 'manual']));
    expect(core.call({ op: 'nope' })).toEqual({ error: 'unknown op "nope"' });
  });

  it('takes words outside ASCII both ways', async () => {
    const core = await start();
    const files = folder();
    const doc = JSON.parse(files['sign-in.case.json']) as Record<string, unknown>;
    const got = core.call({ op: 'check', file: 'sign-in.case.json', doc: { ...doc, title: 'Anmeldung → grün ✓ 😀' }, files });
    expect(got.problems).toEqual([]);
    expect(got.text).toContain('Anmeldung → grün ✓ 😀');
  });

  it('gives back the memory of every call: a thousand calls do not grow it', async () => {
    const bytes = readFileSync(coreWasmPath());
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const memory = instance.exports.memory as WebAssembly.Memory;
    const core = await startCore(bytes);
    const files = folder();
    const request = { op: 'read', file: 'sign-in.case.json', text: files['sign-in.case.json'], files };
    // the instance of startCore is its own; measure one we hold, driven the same way
    const x = instance.exports as unknown as { alloc(n: number): number; call(p: number, n: number): bigint; free(p: number, n: number): void };
    const input = new TextEncoder().encode(JSON.stringify(request));
    const once = () => {
      const p = x.alloc(input.length);
      new Uint8Array(memory.buffer, p, input.length).set(input);
      const packed = x.call(p, input.length);
      x.free(Number(packed >> 32n), Number(packed & 0xffffffffn));
    };
    for (let i = 0; i < 20; i++) once();
    const before = memory.buffer.byteLength;
    for (let i = 0; i < 1000; i++) once();
    expect(memory.buffer.byteLength).toBe(before);
    expect(core.call(request).problems).toEqual([]);
  });

  it('takes a request larger than its memory at the start', async () => {
    const core = await start();
    const big = 'x'.repeat(4 * 1024 * 1024);
    const got = core.call({ op: 'read', file: 'a.case.json', text: big });
    expect((got.refused as { message: string }).message).toMatch(/^larger than/);
  });

  it('starts from the part of a packed page', async () => {
    const html = assemble({ css: '', js: '', parts: { core: readFileSync(coreWasmPath()) }, build: 'test' });
    const part = /<script id="core" type="application\/octet-stream">([\s\S]*?)<\/script>/.exec(html)?.[1];
    expect(part).toBeTruthy();
    const core = await embeddedCore({ getElementById: (id: string) => (id === 'core' ? ({ textContent: part } as HTMLElement) : null) });
    expect(core?.call({ op: 'engines' }).engines).toEqual(expect.arrayContaining(['manual']));
    expect(await embeddedCore({ getElementById: () => null })).toBeNull();
  });
});
