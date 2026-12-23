// The tab View: what this app offers in it (the overview flat, the stepped run and the release in a submenu, none of
// the two in the web variant) through the kit's rule, and which view is current.
import { describe, expect, it } from 'vitest';
import { viewMenu, type ViewFacts } from 'appkit-ui/viewTabMenu';
import { shownView, VIEW_GROUPS, type ViewNeed } from './viewTabMenu';

const facts = (step: boolean, machines = step): ViewFacts<ViewNeed> => ({ can: (n) => (n === 'step' ? step : machines) });
const shape = (f: ViewFacts<ViewNeed>) =>
  viewMenu(f, VIEW_GROUPS).map((e) =>
    e.kind === 'section' ? `§${e.group}` : e.kind === 'view' ? e.id : `${e.group}▸${e.views.map((v) => v.id).join(',')}`,
  );

describe('viewTabMenu', () => {
  it('shows the overview flat and the run and the release in a submenu on a hub', () => {
    expect(shape(facts(true))).toEqual(['§daily', 'overview', 'machines', 'run▸step,release']);
  });

  it('leaves the submenu out where there is no stepped run (the web variant)', () => {
    expect(shape(facts(false))).toEqual(['§daily', 'overview']);
    // a phone through a hub reads the machines and steps nothing
    expect(shape(facts(false, true))).toEqual(['§daily', 'overview', 'machines']);
  });

  it('holds every view once', () => {
    expect(VIEW_GROUPS.flatMap((g) => g.views.map((v) => v.id))).toEqual(['overview', 'machines', 'step', 'release']);
  });

  it('names the view shown, and none while a repository is open', () => {
    const at = (s: Partial<Parameters<typeof shownView>[0]>) =>
      shownView({ openKey: null, stepView: false, releaseView: false, machinesView: false, ...s });
    expect(at({})).toBe('overview');
    expect(at({ stepView: true })).toBe('step');
    expect(at({ releaseView: true })).toBe('release');
    // the release named from a repository's page: the release is shown, not the repository
    expect(at({ releaseView: true, openKey: 'alpha' })).toBe('release');
    expect(at({ openKey: 'alpha' })).toBe(null);
    expect(at({ machinesView: true })).toBe('machines');
  });
});
