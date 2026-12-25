import { describe, expect, it } from 'vitest';
import { endedBy, guardFor, guardsFrom, guardTip, guardWord, restartedFor, waitsFor, type Guard, type SoloEnd } from './guard';
import { DICTIONARIES, textsOf } from './i18n';

const why: SoloEnd = { by: ['pull_request'], day: '2027-01-15' };

describe('the runner guard of the repositories', () => {
  it('reads the mode and why solo mode ended, whatever the case of the name', () => {
    const guards = guardsFrom({
      exit: 0,
      list: 'read',
      repos: [
        { name: 'o/alone', guard: 'solo', flipped: null },
        { name: 'O/Lost', guard: 'auto', flipped: why },
        { name: 'o/new', guard: 'surprise' },
        { guard: 'solo' },
        null,
      ],
    });
    expect(guardFor(guards, 'O/alone')).toEqual({ mode: 'solo', flipped: null });
    expect(guardFor(guards, 'o/lost')).toEqual({ mode: 'auto', flipped: why });
    // a mode this page does not know is none it could explain
    expect(guardFor(guards, 'o/new')).toEqual({ mode: null, flipped: null });
    for (const none of ['o/other', 'constructor', '', null, undefined]) expect(guardFor(guards, none)).toBeNull();
    expect(guardFor(null, 'o/alone')).toBeNull();
  });

  it('a refused commit waits for its release, but never in solo mode', () => {
    const sha = 'e'.repeat(40);
    const guards = guardsFrom({ exit: 0, list: 'read', repos: [{ name: 'o/alone', guard: 'solo', flipped: null }, { name: 'o/kept', guard: 'auto', flipped: null }] });
    expect(waitsFor(guards, { github: 'o/kept', refused: sha })).toBe(sha);
    expect(waitsFor(guards, { github: 'O/Alone', refused: sha })).toBeNull();
    // a repository the list does not name, and a page without the list (a folder): what the engine says stands
    expect(waitsFor(guards, { github: 'o/other', refused: sha })).toBe(sha);
    expect(waitsFor(null, { github: 'o/kept', refused: sha })).toBe(sha);
    expect(waitsFor(guards, { github: 'o/kept', refused: null })).toBeNull();
  });

  it('a commit this page released with its runs started again waits no more; any other commit of the repository does', () => {
    const sha = 'e'.repeat(40);
    const other = 'f'.repeat(40);
    const released = { 'o/kept': sha };
    const row = { github: 'O/Kept', refused: sha };
    expect(restartedFor(row, released)).toBe(sha);
    expect(waitsFor(null, row, released)).toBeNull();
    // the branch moved on and the next commit was refused: that one waits
    expect(restartedFor({ github: 'o/kept', refused: other }, released)).toBeNull();
    expect(waitsFor(null, { github: 'o/kept', refused: other }, released)).toBe(other);
    // another repository with the same commit id, a row without a refused run, a row GitHub does not know
    expect(restartedFor({ github: 'o/else', refused: sha }, released)).toBeNull();
    expect(restartedFor({ github: 'o/kept', refused: null }, released)).toBeNull();
    expect(restartedFor({ github: null, refused: sha }, released)).toBeNull();
    expect(waitsFor(null, row, {})).toBe(sha);
  });

  it('shows nothing when the engine did not answer the step', () => {
    for (const doc of [null, 'x', {}, { exit: 2, repos: [] }, { exit: 0 }]) expect(guardsFrom(doc)).toBeNull();
    const torn = (list: unknown) => guardsFrom({ exit: 0, list, repos: [] })?.torn;
    expect([torn('read'), torn(null), torn('partial'), torn('unread')]).toEqual([false, false, true, true]);
  });

  it('says what ended solo mode, and only words it knows', () => {
    const end = (flipped: unknown) => guardFor(guardsFrom({ exit: 0, repos: [{ name: 'o/r', guard: 'auto', flipped }] }), 'o/r')?.flipped ?? null;
    const said = (flipped: unknown) => endedBy(end(flipped) as SoloEnd, textsOf('en'));
    expect(said({ by: ['pull_request', 'collaborator'], day: '2027-01-15' })).toBe('another collaborator, a pull request by somebody else (2027-01-15)');
    expect(said({ by: ['eve'], day: 'today' })).toBe('somebody else was found');
    expect(end('pull request by eve')).toBeNull();
  });

  it('has a word and a sentence for each', () => {
    const of = (mode: Guard['mode'], flipped: SoloEnd | null = null) => ({ mode, flipped });
    expect(guardWord(of('solo'))).toBe('guard.solo');
    expect(guardWord(of('auto', why))).toBe('guard.ended');
    expect(guardWord(of('off', why))).toBe('guard.off');
    expect(guardWord(null)).toBe('guard.unknown');
    for (const g of [of('solo'), of('auto'), of('always'), of('off'), of(null), null]) {
      expect(DICTIONARIES.en).toHaveProperty([guardWord(g)]);
      expect(DICTIONARIES.en).toHaveProperty([guardTip(g)]);
    }
  });
});
