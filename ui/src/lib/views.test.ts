import { describe, expect, it } from 'vitest';
import { shownView, tabOf, viewsOf, type ViewState } from './views';

const at = (s: Partial<ViewState>): ViewState => ({ openKey: null, stepView: false, releaseView: false, machinesView: false, ...s });

describe('the views of the page', () => {
  it('are four on a hub, and only those the source can fill elsewhere', () => {
    expect(viewsOf({ hasStep: true, hasMachines: true })).toEqual(['overview', 'machines', 'step', 'release']);
    expect(viewsOf({ hasStep: false, hasMachines: true })).toEqual(['overview', 'machines']);
    expect(viewsOf({ hasStep: false, hasMachines: false })).toEqual(['overview']);
  });

  it('say which one is shown, and none while a repository is open', () => {
    expect(shownView(at({}))).toBe('overview');
    expect(shownView(at({ stepView: true }))).toBe('step');
    expect(shownView(at({ releaseView: true }))).toBe('release');
    // the release named from a repository's page: the release is shown, not the repository
    expect(shownView(at({ releaseView: true, openKey: 'alpha' }))).toBe('release');
    expect(shownView(at({ openKey: 'alpha' }))).toBe(null);
    expect(shownView(at({ machinesView: true }))).toBe('machines');
  });

  it('put the page of a repository into the tab it is opened from', () => {
    expect(tabOf(at({ openKey: 'alpha' }))).toBe('overview');
    expect(tabOf(at({ stepView: true, openKey: 'alpha' }))).toBe('step');
  });
});
