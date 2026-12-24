// What the page needs of an engine, asked in the page itself (opened from disk), in Chrome, Firefox and WebKit: the
// browser APIs of the way in, and the core of the editor started from the part of the file under its policy.

import { expect, isMachineFault, test } from './load-guard';
import { pageUrl, violations, watchPage } from './page';

test.use({ locale: 'en-US' });

test('the browser APIs of the way in, as this engine has them', async ({ page }, testInfo) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  await expect(page.getByRole('heading', { name: 'Open an export folder' })).toBeVisible();
  const apis = await page.evaluate(() => ({
    userAgent: navigator.userAgent,
    showDirectoryPicker: 'showDirectoryPicker' in window,
    webkitdirectory: 'webkitdirectory' in document.createElement('input'),
    decompressionStream: typeof DecompressionStream === 'function',
    webAssembly: typeof WebAssembly === 'object',
  }));
  console.log(`[engine-apis] ${testInfo.project.name} ${JSON.stringify(apis)}`);
  expect(apis.webkitdirectory).toBe(true);
  expect(apis.decompressionStream).toBe(true);
  expect(apis.webAssembly).toBe(true);
  // The picker is Chromium's alone; the read only way in is for the others (readonly.spec.ts).
  expect(apis.showDirectoryPicker).toBe(testInfo.project.name === 'chrome');
  expect(seen.requests).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the core of the test case editor starts from the part of the file, under its policy', async ({ page }) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  // as src/web/core.ts starts it: gzip + base64 in <script id="core">, compiled from those bytes, one call
  const engines = await page.evaluate(async () => {
    const text = document.getElementById('core')?.textContent ?? '';
    const raw = atob(text.replace(/\s/g, ''));
    const zipped = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const bytes = await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const x = instance.exports as unknown as {
      memory: WebAssembly.Memory;
      alloc(n: number): number;
      call(p: number, n: number): bigint;
      free(p: number, n: number): void;
    };
    const input = new TextEncoder().encode('{"op":"engines"}');
    const p = x.alloc(input.length);
    new Uint8Array(x.memory.buffer, p, input.length).set(input);
    const packed = BigInt.asUintN(64, x.call(p, input.length));
    const at = Number(packed >> 32n);
    const len = Number(packed & 0xffffffffn);
    const answer = new TextDecoder().decode(new Uint8Array(x.memory.buffer, at, len));
    x.free(at, len);
    return (JSON.parse(answer) as { engines: string[] }).engines;
  });
  expect(engines).toEqual(expect.arrayContaining(['browser', 'rpc', 'manual']));
  expect(seen.requests).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
