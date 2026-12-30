// The step of the build of the web variant that looks for views only the hub can fill.
//
// The web variant is one file, so a view behind an `await import` is in it like any other, also one that only the hub can
// fill: the tree of the code and the section "Often used" were 33 kB that nobody could ever see there. The views that
// need the hub are left out when that page is built (`import.meta.env.MODE`), and this step fails the build when one is
// in it all the same. It looks at the build that is made anyway: a unit test that built the page for itself, twice, took
// 7 to 16 s on the runner that publishes and once ran out of its 30 s there (web run 52447439097).

import type { Plugin } from 'vite';

/** What of a file of the build is read here: Rolldown's `OutputChunk` and `OutputAsset`. */
export type BuiltFile = { type: 'asset' } | { type: 'chunk'; modules: Record<string, { renderedLength: number }> };

/** The views (`src/views/*.svelte`) with code in the build, by name. */
export function viewsIn(files: Iterable<BuiltFile>): string[] {
  return [...files]
    .flatMap((file) => (file.type === 'chunk' ? Object.entries(file.modules) : []))
    .filter(([, module]) => module.renderedLength > 0)
    .map(([id]) => /\/src\/views\/(\w+)\.svelte$/.exec(id.replaceAll('\\', '/'))?.[1] ?? '')
    .filter(Boolean);
}

/**
 * What is wrong with a build that must hold none of `hubOnly`, `null` when nothing is. A build in which no view is seen
 * at all is wrong too: then the paths changed and the step would see nothing, whatever is in it.
 */
export function hubOnlyFault(files: Iterable<BuiltFile>, hubOnly: readonly string[]): string | null {
  const views = viewsIn(files);
  if (views.length === 0) return 'hubOnlyViews: no view of src/views is in this build, so nothing was checked';
  const found = hubOnly.filter((view) => views.includes(view));
  return found.length > 0 ? `hubOnlyViews: only the hub can fill ${found.join(' and ')}, but the page of the web variant holds it` : null;
}

/** The step: `hubOnly` are the views the page must not hold; `exists` says whether a view is in the source. */
export function hubOnlyViewsPlugin(hubOnly: readonly string[], exists: (view: string) => boolean): Plugin {
  return {
    name: 'testing:hub-only-views',
    apply: 'build',
    buildStart() {
      // A view that was renamed is never found, and the step would pass for ever.
      const gone = hubOnly.filter((view) => !exists(view));
      if (gone.length > 0) this.error(`hubOnlyViews: src/views has no ${gone.join(' and no ')}`);
    },
    generateBundle(_options, bundle) {
      const fault = hubOnlyFault(Object.values(bundle), hubOnly);
      if (fault !== null) this.error(fault);
    },
  };
}
