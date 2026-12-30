// The views of the page, which are its tabs, and which of them is shown. A view the source cannot fill (the web variant
// has no stepped run, no release and no machines) is left out, not greyed.

/** The overview of all repositories, the machines of the pool, the stepped run and the release of a commit. */
export type ViewId = 'overview' | 'machines' | 'step' | 'release';

/** What a source can do, as far as a view needs it (`Reader`). */
export interface ViewFacts {
  /** A hub that runs tests step by step and releases commits. */
  hasStep: boolean;
  /** A source that can say which machines of the pool take runs. */
  hasMachines: boolean;
}

const VIEWS: readonly { id: ViewId; needs?: keyof ViewFacts }[] = [
  { id: 'overview' },
  { id: 'machines', needs: 'hasMachines' },
  { id: 'step', needs: 'hasStep' },
  { id: 'release', needs: 'hasStep' },
];

/** The views of this source, in the order of the tabs. */
export const viewsOf = (facts: ViewFacts): ViewId[] => VIEWS.filter(({ needs }) => needs === undefined || facts[needs]).map(({ id }) => id);

/** Where the page is: one of the views, or a place that is none of them (a repository, its test cases). */
export interface ViewState {
  /** The repository that is open (its page, or its test cases in the editor). */
  openKey: string | null;
  stepView: boolean;
  releaseView: boolean;
  machinesView: boolean;
}

/** The view that is shown; `null` while a repository is open. */
export function shownView(s: ViewState): ViewId | null {
  if (s.machinesView) return 'machines';
  if (s.releaseView) return 'release';
  if (s.stepView) return 'step';
  if (s.openKey !== null) return null;
  return 'overview';
}

/** The tab that is open: a repository is opened from the overview, and its page stands in that tab. */
export const tabOf = (s: ViewState): ViewId => shownView(s) ?? 'overview';
