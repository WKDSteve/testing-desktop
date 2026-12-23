// The tab "View" of the menu bar: what of it is this app's (tasks-vault
// ALL/Menue-Struktur-tasks-desktop-Konzept-2026-11-23.md, decisions D1 to D3). The rule that turns groups into entries
// (a section, a submenu from two offered views on, one view plain, none missing) is the kit's: appkit-ui/viewTabMenu.
// The groups are data: a group changes from a section to a submenu (or back) by one word here. A view that is not
// offered (the web variant has no stepped run and no release) is left out, not greyed. What is not a view (a switch of
// the display, reading again, the start with the login) is in the tab Options.

import type { ViewGroup } from 'appkit-ui/viewTabMenu';

export type ViewGroupId = 'daily' | 'run';

/** The views of the menu: the overview of all repositories, the stepped run and the release of a commit. */
export type ViewId = 'overview' | 'machines' | 'step' | 'release';

/** `step`: a hub that runs tests step by step and releases commits (not the web variant); `machines`: a source that
 * can say which machines of the pool take runs (a hub, also through a phone). */
export type ViewNeed = 'step' | 'machines';

/** The groups of the tab, in the order of the menu: the daily view flat, the run and the release as a submenu. */
export const VIEW_GROUPS: readonly ViewGroup<ViewId, ViewNeed, ViewGroupId>[] = [
  { id: 'daily', form: 'section', views: [{ id: 'overview' }, { id: 'machines', needs: ['machines'] }] },
  {
    id: 'run',
    form: 'submenu',
    views: [
      { id: 'step', needs: ['step'] },
      { id: 'release', needs: ['step'] },
    ],
  },
];

/** Where the page is: one of the views, or a place that is none of them (a repository, its test cases). */
export interface ViewState {
  /** The repository that is open (its page, or its test cases in the editor). */
  openKey: string | null;
  stepView: boolean;
  releaseView: boolean;
  machinesView: boolean;
}

/** The view shown now, or null when the page shows a repository (or its test cases): then no view is current. */
export function shownView(s: ViewState): ViewId | null {
  if (s.machinesView) return 'machines';
  if (s.releaseView) return 'release';
  if (s.stepView) return 'step';
  if (s.openKey !== null) return null;
  return 'overview';
}
