// The step that keeps the views of the hub out of the web variant, on small builds of its own. That the real page passes
// it is `pnpm web:build`, which fails otherwise.

import { build, type InlineConfig, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import viteConfig from '../vite.config';
import { hubOnlyFault, hubOnlyViewsPlugin, viewsIn, type BuiltFile } from './hubOnlyViews';

const chunk = (modules: Record<string, number>): BuiltFile => ({
  type: 'chunk',
  modules: Object.fromEntries(Object.entries(modules).map(([id, renderedLength]) => [id, { renderedLength }])),
});

/** A page of two views, `Code` behind a gate that is open or shut, built with the step. */
async function buildPage(gate: boolean, exists = (_view: string): boolean => true): Promise<unknown> {
  const sources: Record<string, string> = {
    '/src/main.js': `import '/src/views/Fleet.svelte'; if (${gate}) import('/src/views/Code.svelte').then(console.log);`,
    '/src/views/Fleet.svelte': `console.log('fleet');`,
    '/src/views/Code.svelte': `export default 'code';`,
  };
  const memory: Plugin = { name: 'memory', enforce: 'pre', resolveId: (id) => (id in sources ? id : null), load: (id) => sources[id] ?? null };
  const config: InlineConfig = {
    configFile: false,
    logLevel: 'silent',
    plugins: [memory, hubOnlyViewsPlugin(['Code'], exists)],
    build: { write: false, minify: false, rollupOptions: { input: '/src/main.js', output: { codeSplitting: false } } },
  };
  return build(config);
}

describe('the views that need the hub', () => {
  it('fail a build that holds one, and pass one that leaves it out', async () => {
    await expect(buildPage(true)).rejects.toThrow(/only the hub can fill Code/);
    await expect(buildPage(false)).resolves.toBeDefined();
  });

  it('fail a build when the view they name is not in the source any more', async () => {
    await expect(buildPage(false, () => false)).rejects.toThrow(/src\/views has no Code/);
  });

  it('are found by their path on Windows too, and only with code in the build', () => {
    const files = [chunk({ 'E:\\repos\\ui\\src\\views\\Editor.svelte': 10, '/ui/src/views/Code.svelte': 0, '/ui/src/lib/Tip.svelte': 5 }), { type: 'asset' as const }];
    expect(viewsIn(files)).toEqual(['Editor']);
    expect(hubOnlyFault(files, ['Code'])).toBeNull();
  });

  it('do not pass a build in which no view is seen', () => {
    expect(hubOnlyFault([chunk({ '/ui/source/Editor.svelte': 10 })], ['Code'])).toMatch(/nothing was checked/);
  });

  it('are looked for in the build of the web variant alone', () => {
    const steps = (mode: string) => (viteConfig({ mode }).plugins ?? []).flat().map((p) => (p && 'name' in p ? p.name : ''));
    expect(steps('web')).toContain('testing:hub-only-views');
    expect(steps('production')).not.toContain('testing:hub-only-views');
  });
});
