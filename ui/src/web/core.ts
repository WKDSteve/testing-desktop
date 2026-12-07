// The core of the test case editor in the web variant: crates/testcase-wasm, which the single file carries as its part
// `core` (gzip + base64 in `<script id="core" type="application/octet-stream">`, web/pack.mjs). One call: a JSON request
// in, a JSON answer out (`testcase_core::web`); the boundary is three functions and the memory of the module.

/** What the module gives (crates/testcase-wasm/src/lib.rs). */
interface Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  call(ptr: number, len: number): bigint;
  free(ptr: number, len: number): void;
}

/** The core, started. */
export interface Core {
  /** The answer of the core to `request`: always an object; `{ error }` for a request it does not take. */
  call(request: Record<string, unknown>): Record<string, unknown>;
}

/**
 * The buffer of an answer, from what `call` gives: `(ptr << 32) | len` as a u64, which reaches JS as a signed i64 (a
 * BigInt below zero once `ptr` has its top bit), so it is read unsigned.
 */
export function answerAt(packed: bigint): { at: number; len: number } {
  const u = BigInt.asUintN(64, packed);
  return { at: Number(u >> 32n), len: Number(u & 0xffffffffn) };
}

/**
 * The address `alloc` gives: a wasm `i32`, which reaches JS signed (below zero once its top bit is set), so it is read
 * unsigned. `call` and `free` take it back either way.
 */
export function allocAt(ptr: number): number {
  return ptr >>> 0;
}

/** Start the core from the bytes of its module. */
export async function startCore(bytes: BufferSource): Promise<Core> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const x = instance.exports as unknown as Exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return {
    call(request) {
      const input = encoder.encode(JSON.stringify(request));
      const ptr = allocAt(x.alloc(input.length));
      // the memory may grow at any call: a view is taken after it, never kept
      new Uint8Array(x.memory.buffer, ptr, input.length).set(input);
      const { at, len } = answerAt(x.call(ptr, input.length));
      const text = decoder.decode(new Uint8Array(x.memory.buffer, at, len));
      x.free(at, len);
      return JSON.parse(text) as Record<string, unknown>;
    },
  };
}

/** base64 -> bytes. */
function base64Bytes(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text.trim());
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** gzip -> bytes. */
async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new Response(source.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** Start the core the page carries as its part `core`; null when the page has none (the hub's page, a dev server). */
export async function embeddedCore(doc: Pick<Document, 'getElementById'> = document): Promise<Core | null> {
  const part = doc.getElementById('core')?.textContent;
  if (!part) return null;
  return startCore(await gunzip(base64Bytes(part)));
}
