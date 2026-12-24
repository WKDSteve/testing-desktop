import { describe, expect, it, vi } from 'vitest';
import source from '../../../mobile/src/update.rs?raw';
import { MOBILE_DICTIONARIES } from '../lib/i18n-mobile';
import { Shell } from './shell';
import { UpdateModel, updateProblem } from './update.svelte';

const IDLE = {
  supported: true,
  version: '0.1.0',
  build: 100,
  auto: false,
  told: true,
  found: null as unknown,
  loading: false,
  seen: 0,
  loaded: false,
};
const FOUND = { version: '0.1.0', build: 200, bytes: 1000 };

/** A shell whose commands a test sets; `asked` is what the page asked for, without the questions for the state. */
function fake(state: Record<string, unknown> = {}) {
  const now: Record<string, unknown> = { ...IDLE, ...state };
  const asked: string[] = [];
  const answers: Record<string, () => unknown> = {};
  const shell = new Shell(async (cmd) => {
    if (cmd !== 'update_state') asked.push(cmd);
    const answer = answers[cmd];
    if (answer) await answer();
    return { ...now };
  });
  const refuse = (kind: string) => () => Promise.reject({ kind });
  return { model: new UpdateModel(shell, 1), now, asked, answers, refuse };
}

describe('the words of an update', () => {
  it('there are some for every reason of the shell, in both languages', () => {
    const list = /const WORDS: \[&str; (\d+)\] = \[([^\]]*)\]/.exec(source);
    const words = [...(list?.[2] ?? '').matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!);
    expect(words).toHaveLength(Number(list?.[1]));
    for (const word of words) {
      const key = updateProblem(word);
      if (word === 'cancelled' || word === 'busy') {
        expect(key, word).toBeNull();
        continue;
      }
      expect(MOBILE_DICTIONARIES.de, word).toHaveProperty([key!]);
      // only what is really unknown says no more than that it failed
      expect(key === 'mobile.update.err.failed', word).toBe(word === 'failed');
    }
    expect(updateProblem('something new')).toBe('mobile.update.err.failed');
  });
});

describe('the steps of an update', () => {
  it('opening the app only asks the shell: nothing is loaded', async () => {
    const f = fake({ found: FOUND });
    await f.model.open();
    expect(f.asked).toEqual(['update_opened']);
    expect(f.model.step).toBe('load');
  });

  it('a preview on a desktop has no step', async () => {
    const f = fake({ supported: false, found: FOUND });
    await f.model.open();
    expect(f.asked).toEqual([]);
    expect(f.model.step).toBeNull();
  });

  it('looking says when this is the newest version, and why it did not work', async () => {
    const f = fake();
    await f.model.open();
    await f.model.look();
    expect(f.model.outcome).toBe('mobile.update.newest');
    f.answers['update_look'] = f.refuse('offline');
    await f.model.look();
    expect(f.model.outcome).toBeNull();
    expect(f.model.problem).toBe('mobile.update.err.offline');
    f.answers['update_look'] = () => (f.now['found'] = FOUND);
    await f.model.look();
    expect(f.model.problem).toBeNull();
    expect(f.model.outcome).toBeNull();
    expect(f.model.step).toBe('load');
  });

  it('asks for the permission first, then loads, then installs, each by its own tap', async () => {
    const f = fake({ found: FOUND });
    await f.model.open();
    f.asked.length = 0;
    f.answers['update_load'] = f.refuse('not_allowed');
    await f.model.next();
    expect(f.model.step).toBe('allow');
    expect(f.model.problem).toBe('mobile.update.err.not_allowed');
    f.answers['update_allow'] = f.refuse('not_allowed');
    await f.model.next();
    expect(f.model.step).toBe('allow');
    f.answers['update_allow'] = () => undefined;
    await f.model.next();
    expect(f.model.step).toBe('load');
    expect(f.model.problem).toBeNull();
    f.answers['update_load'] = () => (f.now['loaded'] = true);
    await f.model.next();
    expect(f.model.step).toBe('install');
    expect(f.model.outcome).toBe('mobile.update.loaded');
    expect(f.asked).toEqual(['update_load', 'update_allow', 'update_allow', 'update_load']);
    // the person said no to Android: no word about it, and it can be tried again
    f.answers['update_install'] = f.refuse('cancelled');
    await f.model.next();
    expect(f.model.problem).toBeNull();
    expect(f.model.step).toBe('install');
  });

  it('counts while it loads, can be stopped, and a double tap does not stop it', async () => {
    const f = fake({ found: FOUND });
    await f.model.open();
    f.asked.length = 0;
    let end: (e: unknown) => void = () => undefined;
    f.answers['update_load'] = async () => {
      // the permission is asked first: for a moment nothing is loading yet
      await new Promise((done) => setTimeout(done, 20));
      Object.assign(f.now, { loading: true, seen: 400 });
      return new Promise((_, reject) => (end = reject));
    };
    const load = f.model.next();
    await vi.waitFor(() => expect(f.model.info?.seen).toBe(400));
    expect(f.model.step).toBe('stop');
    await f.model.next();
    expect(f.asked).toEqual(['update_load']);
    const later = Date.now() + 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    f.answers['update_stop'] = () => {
      f.now['loading'] = false;
      end({ kind: 'cancelled' });
    };
    await f.model.next();
    clock.mockRestore();
    await load;
    expect(f.asked).toEqual(['update_load', 'update_stop']);
    expect(f.model.step).toBe('load');
    expect(f.model.problem).toBeNull();
  });
});

describe('what the shell says is checked', () => {
  it('takes no version, number or size that is not one', async () => {
    const f = fake({ version: '<b>', build: -1, found: { version: 'a b', build: '7', bytes: 5 }, seen: 'x' });
    await f.model.open();
    expect(f.model.info).toMatchObject({ version: '', build: null, seen: 0, found: { version: null, build: null, bytes: 5 } });
    const g = fake({ found: { version: '1', build: 7, bytes: 0 } });
    await g.model.open();
    expect(g.model.info?.found).toBeNull();
  });
});
