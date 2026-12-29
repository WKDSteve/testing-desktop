// The web variant is one file, so a view behind an `await import` is in it like any other, also one that only the hub can
// fill: the tree of the code and the section "Often used" were 33 kB that nobody could ever see there. The views that need
// the hub are left out when that page is built (`import.meta.env.MODE`).

import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

/** The views (`src/views/*.svelte`) whose script is in the build of a mode. */
async function views(mode: string): Promise<string[]> {
  const built = await build({ root, configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)), mode, logLevel: 'silent', build: { write: false } });
  const chunks = [built].flat().flatMap((one) => ('output' in one ? one.output : []));
  const found = chunks.flatMap((chunk) => (chunk.type === 'chunk' ? Object.entries(chunk.modules) : []));
  return found.flatMap(([id, { renderedLength }]) => (renderedLength > 0 ? [/\/src\/views\/(\w+)\.svelte$/.exec(id.replaceAll('\\', '/'))?.[1] ?? ''] : [])).filter(Boolean);
}

describe('the views that need the hub', () => {
  // Under Vitest it is `test`, and Vite would build the page as for development, with nothing left out.
  beforeEach(() => void vi.stubEnv('NODE_ENV', 'production'));
  afterEach(() => void vi.unstubAllEnvs());

  it('are on its page and not in the one file of the web variant', async () => {
    const [hub, web] = [await views('production'), await views('web')];
    expect(hub).toEqual(expect.arrayContaining(['Editor', 'Detail', 'Code', 'Usage']));
    expect(web).toEqual(expect.arrayContaining(['Editor', 'Detail']));
    expect(web.filter((view) => ['Code', 'Usage'].includes(view))).toEqual([]);
  });
});
