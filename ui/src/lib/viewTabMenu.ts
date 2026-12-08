// The tab "View" of the menu bar: the views of the page in groups, after the pattern of tasks-desktop (a copy of
// tasks-desktop@6360b325 ui/src/lib/viewTabMenu.ts, cut to the views of this app; tasks-vault
// ALL/Menue-Struktur-tasks-desktop-Konzept-2026-11-23.md, decisions D1 to D3).
// The groups are data: a group changes from a section to a submenu (or back) by one word here. A view that is not
// offered (the web variant has no stepped run and no release) is left out, not greyed; a submenu is shown from two
// views on, with one it becomes a plain entry, with none it is missing. What is not a view (a switch of the display,
// reading again, the start with the login) is in the tab Options.

export type ViewGroupId = 'daily' | 'run';

/** The views of the menu: the overview of all repositories, the stepped run and the release of a commit. */
export type ViewId = 'overview' | 'step' | 'release';

/** How a group is shown: a section with a heading, a submenu, or its views alone (no heading). */
export type ViewGroupForm = 'section' | 'submenu' | 'bare';

export interface ViewEntry {
  id: ViewId;
  /** What the page must be able to do for the view; without it the view is left out. */
  needs?: readonly ViewNeed[];
}

/** `step`: a hub that runs tests step by step and releases commits (not the web variant). */
export type ViewNeed = 'step';

export interface ViewGroup {
  id: ViewGroupId;
  form: ViewGroupForm;
  views: readonly ViewEntry[];
}

/** The groups of the tab, in the order of the menu: the daily view flat, the run and the release as a submenu. */
export const VIEW_GROUPS: readonly ViewGroup[] = [
  { id: 'daily', form: 'section', views: [{ id: 'overview' }] },
  {
    id: 'run',
    form: 'submenu',
    views: [
      { id: 'step', needs: ['step'] },
      { id: 'release', needs: ['step'] },
    ],
  },
];

/** What decides which views are offered. */
export interface ViewFacts {
  can: (need: ViewNeed) => boolean;
}

/** One entry of the menu: a heading, a view, or a submenu with its views. */
export type ViewMenuEntry =
  | { kind: 'section'; group: ViewGroupId }
  | { kind: 'view'; id: ViewId }
  | { kind: 'submenu'; group: ViewGroupId; views: ViewId[] };

const offered = (view: ViewEntry, facts: ViewFacts): boolean => (view.needs ?? []).every((n) => facts.can(n));

/** The entries of the tab with what is offered now. */
export function viewMenu(facts: ViewFacts, groups: readonly ViewGroup[] = VIEW_GROUPS): ViewMenuEntry[] {
  const out: ViewMenuEntry[] = [];
  for (const group of groups) {
    const views = group.views.filter((v) => offered(v, facts)).map((v) => v.id);
    if (views.length === 0) continue;
    if (group.form === 'submenu' && views.length >= 2) {
      out.push({ kind: 'submenu', group: group.id, views });
      continue;
    }
    if (group.form === 'section') out.push({ kind: 'section', group: group.id });
    for (const id of views) out.push({ kind: 'view', id });
  }
  return out;
}

/** Where the page is: one of the views, or a place that is none of them (a repository, its test cases). */
export interface ViewState {
  /** The repository that is open (its page, or its test cases in the editor). */
  openKey: string | null;
  stepView: boolean;
  releaseView: boolean;
}

/** The view shown now, or null when the page shows a repository (or its test cases): then no view is current. */
export function shownView(s: ViewState): ViewId | null {
  if (s.releaseView) return 'release';
  if (s.stepView) return 'step';
  if (s.openKey !== null) return null;
  return 'overview';
}
