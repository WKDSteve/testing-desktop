// The tab View: the overview flat, the stepped run and the release in a submenu from two offered views on, one view
// plain, none missing; and which view is current.
import { describe, expect, it } from 'vitest';
import { shownView, viewMenu, VIEW_GROUPS, type ViewFacts, type ViewGroup } from './viewTabMenu';

const facts = (step: boolean): ViewFacts => ({ can: (n) => n === 'step' && step });
const shape = (f: ViewFacts, groups?: readonly ViewGroup[]) =>
  viewMenu(f, groups).map((e) => (e.kind === 'section' ? `§${e.group}` : e.kind === 'view' ? e.id : `${e.group}▸${e.views.join(',')}`));

describe('viewTabMenu', () => {
  it('shows the overview flat and the run and the release in a submenu on a hub', () => {
    expect(shape(facts(true))).toEqual(['§daily', 'overview', 'run▸step,release']);
  });

  it('leaves the submenu out where there is no stepped run (the web variant)', () => {
    expect(shape(facts(false))).toEqual(['§daily', 'overview']);
  });

  it('turns a submenu with one view into a plain entry and leaves one with none out', () => {
    const one: ViewGroup[] = [{ id: 'run', form: 'submenu', views: [{ id: 'step' }, { id: 'release', needs: ['step'] }] }];
    expect(shape(facts(false), one)).toEqual(['step']);
    const none: ViewGroup[] = [{ id: 'run', form: 'submenu', views: [{ id: 'step', needs: ['step'] }] }];
    expect(shape(facts(false), none)).toEqual([]);
  });

  it('puts a bare group without a heading', () => {
    const bare: ViewGroup[] = [{ id: 'daily', form: 'bare', views: [{ id: 'overview' }] }];
    expect(shape(facts(true), bare)).toEqual(['overview']);
  });

  it('holds every view once', () => {
    expect(VIEW_GROUPS.flatMap((g) => g.views.map((v) => v.id))).toEqual(['overview', 'step', 'release']);
  });

  it('names the view shown, and none while a repository is open', () => {
    const at = (s: Partial<Parameters<typeof shownView>[0]>) =>
      shownView({ openKey: null, stepView: false, releaseView: false, ...s });
    expect(at({})).toBe('overview');
    expect(at({ stepView: true })).toBe('step');
    expect(at({ releaseView: true })).toBe('release');
    // the release named from a repository's page: the release is shown, not the repository
    expect(at({ releaseView: true, openKey: 'alpha' })).toBe('release');
    expect(at({ openKey: 'alpha' })).toBe(null);
  });
});
