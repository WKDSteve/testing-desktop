// Where the page is, in its address: `#view=<id>&repo=<key>`. A reload opens the same place, Back and Forward lead
// through the places, and an address can be kept. The form is that of the kit's route (`appkit-ui/route`): the
// fragment, never the path or the query, so it reaches no server; `overview`, where the page starts, is not written.
//
// The links other apps open the page with (`runlink.ts`: a run, commits, a machine) and the pairing code use the same
// fragment. They ask for something once and leave the address, as before; the place stays in it.
//
// Not in the address: the test cases in the editor (a reload opens their repository) and the page of one machine (a
// reload opens the machines).

import { readRoute, routeHash } from 'appkit-ui/route';
import type { App } from './app.svelte';
import { isRepoKey } from './runlink';
import { shownView } from './viewTabMenu';

const VIEWS = ['machines', 'step', 'release'] as const;
type PlaceView = (typeof VIEWS)[number];

/** Where the page is: a view, or `null` for the page under it, the open repository or (without one) the overview. */
export interface Place {
  view: PlaceView | null;
  /** The key of the open repository. */
  repo: string | null;
}

/** The parts of a fragment that ask for something once. */
const LINK_KEYS: readonly string[] = ['pair', 'run', 'file', 'commits', 'machine'];

const partsOf = (hash: string): string[] => (hash.startsWith('#') ? hash.slice(1) : hash).split('&').filter((part) => part !== '');
const keyOf = (part: string): string => part.split('=', 1)[0] ?? '';

/** The place a fragment names. A value of another form counts as not there. */
export function readPlace(hash: string): Place {
  const route = readRoute(hash);
  const repo = route.repo;
  return {
    view: VIEWS.find((view) => view === route.view) ?? null,
    repo: repo !== undefined && isRepoKey(repo) ? repo : null,
  };
}

/** Whether a fragment names a place at all, readable or not. */
const namesPlace = (hash: string): boolean => partsOf(hash).some((part) => ['view', 'repo'].includes(keyOf(part)));

/** Whether a fragment asks for something once (a link of another app, a pairing code). */
const isLink = (hash: string): boolean => partsOf(hash).some((part) => LINK_KEYS.includes(keyOf(part)));

/** `hash` without the parts that ask for something once. */
export function withoutLinks(hash: string): string {
  const parts = partsOf(hash).filter((part) => !LINK_KEYS.includes(keyOf(part)));
  return parts.length === 0 ? '' : `#${parts.join('&')}`;
}

/**
 * `hash` with this place: its parts first, then every other part as it was written. A part that is none (no `=`, a
 * broken escape) goes.
 */
export function withPlace(hash: string, place: Place): string {
  const own = routeHash({ ...(place.view ? { view: place.view } : {}), ...(place.repo ? { repo: place.repo } : {}) });
  const rest = partsOf(hash).filter((part) => {
    const key = keyOf(part);
    return LINK_KEYS.includes(key) || (key !== 'view' && key !== 'repo' && Object.hasOwn(readRoute(part), key));
  });
  const parts = [...partsOf(own), ...rest];
  return parts.length === 0 ? '' : `#${parts.join('&')}`;
}

/** Where the page is now. */
export function placeOf(app: App): Place {
  const view = shownView(app);
  return { view: view === 'overview' ? null : view, repo: app.openKey };
}

/**
 * Go to a place. What the fleet does not have, or this hub cannot show, counts as not there. A draft of the editor with
 * changes asks first (`App.close`, `App.open`): then the page stays where it is.
 */
function goTo(app: App, place: Place): void {
  const repo = place.repo !== null && app.fleet?.repos.some((r) => r.key === place.repo) ? place.repo : null;
  if (repo !== app.openKey) {
    if (repo === null) app.close();
    else void app.open(repo);
    if (app.openKey !== repo) return;
  }
  const can = place.view === 'machines' ? app.hasMachines : app.hasStep;
  const view = can ? place.view : null;
  // a view that is shown already keeps where it stands (the steps of a release, the page of a machine)
  if (view === placeOf(app).view) return;
  if (view === 'machines') app.showMachines();
  else if (view === 'step') app.showStep();
  else if (view === 'release') app.showRelease();
  else {
    app.hideMachines();
    app.hideRelease();
    app.hideStep();
  }
}

/** What of the window the address needs. */
export interface AddressWindow {
  readonly location: { hash: string; pathname: string; search: string };
  readonly history: Pick<History, 'pushState' | 'replaceState'>;
  addEventListener(type: 'hashchange', listener: () => void): void;
  removeEventListener(type: 'hashchange', listener: () => void): void;
}

export interface Address {
  /** The page went somewhere, or became ready (`App.svelte` calls it whenever `phase` or `placeOf` change). */
  follow(): void;
  end(): void;
}

/**
 * Keep the address and the page together. A place the person goes to is a new entry of the history; what the page puts
 * right (a place it does not have, a link that was read, its first place) replaces the entry. Back, Forward and an
 * edited address lead the page to their place.
 *
 * `takeLinks` reads the links of a fragment and takes the pairing code out of it: at the start of the page and at every
 * change of the fragment from outside.
 */
export function followAddress(app: App, window: AddressWindow, takeLinks: (hash: string) => void): Address {
  const { location, history } = window;
  /** The place the address asks for while the page is not ready to go there. */
  let waiting: Place | null = readPlace(location.hash);
  /** The page stands at a place of its own: a change from here on is the person's. */
  let settled = false;

  function write(how: 'pushState' | 'replaceState', from: string = location.hash): void {
    const next = withPlace(withoutLinks(from), waiting ?? placeOf(app));
    if (next !== location.hash) history[how](null, '', location.pathname + location.search + next);
  }

  function take(hash: string): void {
    // it may empty the whole fragment: the place goes back in with the rest
    takeLinks(hash);
    write('replaceState', hash);
  }

  function onHash(): void {
    const hash = location.hash;
    // the page wrote it itself
    if (settled && hash === withPlace(withoutLinks(hash), placeOf(app))) return;
    // a link alone names no place: the page stays where it is
    if (namesPlace(hash) || !isLink(hash)) {
      const place = readPlace(hash);
      if (app.phase === 'ready') goTo(app, place);
      else waiting = place;
    }
    take(hash);
  }

  take(location.hash);
  window.addEventListener('hashchange', onHash);
  return {
    follow() {
      if (app.phase !== 'ready') {
        settled = false;
        return;
      }
      if (waiting !== null) {
        const place = waiting;
        waiting = null;
        // a machine a link named is shown already: it was asked for later than the place
        goTo(app, { repo: place.repo, view: placeOf(app).view ?? place.view });
      }
      write(settled ? 'pushState' : 'replaceState');
      settled = true;
    },
    end: () => window.removeEventListener('hashchange', onHash),
  };
}
