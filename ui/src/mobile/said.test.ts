import { describe, expect, it } from 'vitest';
import { textsOf } from '../lib/i18n';
import { saidKey } from './said';

describe('the words of a refusal on the phone page', () => {
  it('say which side needs an update: the app, or the hub on the PC, in every language', () => {
    expect(saidKey('mobile.err', 'app_too_old')).toBe('mobile.err.app_too_old');
    expect(saidKey('mobile.err', 'hub_too_old')).toBe('mobile.err.hub_too_old');
    // a rerun refused for a version says so too, not only that the hub could not start it
    expect(saidKey('mobile.rerun', 'app_too_old')).toBe('mobile.err.app_too_old');
    expect(saidKey('mobile.rerun', 'hub_too_old')).toBe('mobile.err.hub_too_old');
    expect(textsOf('en')('mobile.err.app_too_old')).toMatch(/^Update needed/);
    expect(textsOf('en')('mobile.err.hub_too_old')).toMatch(/hub is too old/);
    expect(textsOf('de')('mobile.err.app_too_old')).toMatch(/^Update nötig/);
    expect(textsOf('de')('mobile.err.hub_too_old')).toMatch(/Hub ist zu alt/);
  });

  it('are the words of the word, else that it failed', () => {
    expect(saidKey('mobile.err', 'unreachable')).toBe('mobile.err.unreachable');
    expect(saidKey('mobile.err', 'no_such_word')).toBe('mobile.err.failed');
    expect(saidKey('mobile.rerun', 'unreachable')).toBe('mobile.rerun.failed');
  });
});
