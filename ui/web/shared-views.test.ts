// The views are shared by the page on the hub, the web variant and the phone. One that imports the state of the hub's
// page (src/lib/app.svelte.ts) for more than its type takes all of it, the editor's state included, into the bundles of
// the others: 72 kB of the phone's page once, for one `instanceof`. A view asks `Reader.onHub()` instead.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src/', import.meta.url));

/** The imports of the state of the hub's page in a text that are no `import type`. */
const taken = (text: string): string[] => (text.match(/^\s*import\b[^;]*?\/app\.svelte'/gm) ?? []).filter((line) => !/^\s*import type\b/.test(line));

describe('the views all pages share', () => {
  it('know the state of the page on the hub by its type only', () => {
    const files = ['views', 'mobile', 'web'].flatMap((dir) => readdirSync(join(src, dir)).filter((f) => /\.(svelte|ts)$/.test(f)).map((f) => join(dir, f)));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((file) => taken(readFileSync(join(src, file), 'utf8')).length > 0)).toEqual([]);
  });

  it('would be found importing it', () => {
    expect(taken("  import { App } from '../lib/app.svelte';\n")).toHaveLength(1);
    expect(taken("  import type { App } from '../lib/app.svelte';\n")).toEqual([]);
  });
});
