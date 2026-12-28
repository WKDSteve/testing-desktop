// What a page hands to the window "Versions" (lib/versions.ts makes the rows of it). A file of its own: it is part of the
// start of the page, and the window with everything it needs is not.

import type { VersionsVariant } from 'appkit-ui/versions';
import type { About } from './source';

/** What the page knows when the window opens. */
export interface VersionsAsked {
  variant: VersionsVariant;
  /** Who speaks for the engine: a hub that runs it, or the export it wrote. */
  from: 'hub' | 'export';
  /** The version of the program (the hub, the app on the phone); null for a page without one. */
  version: string | null;
  /** The number of the app's build, where the program knows it and the page does not (the phone). */
  buildNumber?: string | null;
  engine: About['engine'];
  /** Why no engine is named: a word of the hub, `no_hub` when the hub itself did not answer. */
  problem: string | null;
}

/** What a hub said (`about`); null: it did not answer. */
export function askedOfHub(about: About | null, variant: 'desktop' | 'mobile'): VersionsAsked {
  return {
    variant,
    from: 'hub',
    version: variant === 'desktop' ? (about?.version ?? null) : null,
    engine: about?.engine ?? null,
    problem: about === null ? 'no_hub' : about.engineProblem,
  };
}

/** What an export says of the engine that wrote it; null: none is open. */
export function askedOfExport(engine: { version: string; git: string; nvim: string } | null, variant: 'web' | 'mobile'): VersionsAsked {
  return { variant, from: 'export', version: null, engine, problem: null };
}
