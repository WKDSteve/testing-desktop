// The place of the page in its address (address.ts): the form of the fragment, and the page and the history
// following each other. The window is a small one with a history of its own; the browser is in e2e/address.spec.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import { followAddress, readPlace, withoutLinks, withPlace } from './address';
import { App, TOKEN_KEY, type StorageLike } from './app.svelte';
import { readMachineLink } from './runlink';
import { HubSource } from './source';

const ALPHA = 'alpha.nvim-356bf237c7fc';

describe('the fragment', () => {
  it('names a view and a repository, in any order and beside other parts', () => {
    expect(readPlace(`#repo=${ALPHA}&x=1&view=step`)).toEqual({ view: 'step', repo: ALPHA });
    expect(readPlace('#view=machines')).toEqual({ view: 'machines', repo: null });
    expect(readPlace('')).toEqual({ view: null, repo: null });
  });

  it('counts a value that is none as not there', () => {
    for (const bad of ['#view=overview', '#view=Step', '#view=constructor', '#view=', '#view=%', '#repo=alpha.nvim', '#repo=../x-356bf237c7fc', '#repo', '#%', '#&&=']) {
      expect(readPlace(bad), bad).toEqual({ view: null, repo: null });
    }
  });

  it('is written with the place first and every other part as it was, links too; a part that is none goes', () => {
    const rest = 'run=a-356bf237c7fc&file=x%2Fy&commits=lib.nvim:abc1234&pair=00ff&later=a%20b';
    expect(withPlace(`#view=step&${rest}`, { view: 'release', repo: ALPHA })).toBe(`#view=release&repo=${ALPHA}&${rest}`);
    expect(withPlace(`#repo=${ALPHA}&${rest}`, { view: null, repo: null })).toBe(`#${rest}`);
    expect(withPlace('#view=step&junk&x=%&=1', { view: null, repo: null })).toBe('');
    expect(withoutLinks(`#view=step&${rest}`)).toBe('#view=step&later=a%20b');
    expect(withoutLinks('#pair=00ff')).toBe('');
  });
});

/** A window with a history: entries of fragments, and `hashchange` when the person moves in it or edits the address. */
class FakeWindow {
  entries: string[];
  at = 0;
  /** What the page does once its state changed (`App.svelte`). */
  after: () => void = () => {};
  private heard = new Set<() => void>();
  readonly location: { hash: string; pathname: string; search: string };
  readonly history: Pick<History, 'pushState' | 'replaceState'>;
  constructor(hash: string) {
    this.entries = [hash];
    const now = (): string => this.entries[this.at] ?? '';
    this.location = { get hash() { return now(); }, pathname: '/', search: '' };
    const hashOf = (url?: string | URL | null): string => String(url).replace(/^[^#]*/, '');
    this.history = {
      pushState: (_data, _unused, url) => {
        this.entries = [...this.entries.slice(0, this.at + 1), hashOf(url)];
        this.at += 1;
      },
      replaceState: (_data, _unused, url) => void (this.entries[this.at] = hashOf(url)),
    };
  }
  addEventListener(_type: 'hashchange', f: () => void): void {
    this.heard.add(f);
  }
  removeEventListener(_type: 'hashchange', f: () => void): void {
    this.heard.delete(f);
  }
  private changed(): void {
    for (const f of this.heard) f();
    this.after();
  }
  go(by: number): void {
    this.at += by;
    this.changed();
  }
  edit(hash: string): void {
    this.history.pushState(null, '', hash);
    this.changed();
  }
}

class Memory implements StorageLike {
  map = new Map<string, string>([[TOKEN_KEY, 't']]);
  getItem = (k: string): string | null => this.map.get(k) ?? null;
  setItem = (k: string, v: string): void => void this.map.set(k, v);
  removeItem = (k: string): void => void this.map.delete(k);
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ends: (() => void)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});

/** A page at an address, before its start; `go` starts it. */
function page(hash: string) {
  const window = new FakeWindow(hash);
  const fetchFn = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === '/api/testing/events') return new Promise<Response>(() => {});
    if (path === '/api/testing/hello') return json({ instance: 'i', version: '0', engine: { ready: true, problem: null } });
    if (path === '/api/testing/fleet') return json(fleetJson);
    return json({ error: { code: 'nope', message: 'nope' } }, 404);
  }) as typeof fetch;
  const app = new App({ hub: new HubSource(fetchFn), session: new Memory(), sleep: () => Promise.resolve() });
  const links = vi.fn((h: string) => {
    window.history.replaceState(null, '', '');
    app.followMachine(readMachineLink(h));
  });
  const address = followAddress(app, window, links);
  window.after = () => address.follow();
  ends.push(() => address.end(), () => app.stop());
  const go = async (): Promise<void> => {
    await app.start(null);
    address.follow();
  };
  /** What the person does, and the address after it. */
  const act = (f: () => unknown): void => {
    void f();
    address.follow();
  };
  return { app, window, links, go, act };
}

const [first, second] = fleetJson.repos.map((r) => r.key) as [string, string];

describe('the page and its address', () => {
  it('writes each place the person goes to as an entry, and Back and Forward lead through them without a new one', async () => {
    const { app, window, go, act } = page('');
    await go();
    expect(window.entries).toEqual(['']);
    act(() => app.open(first));
    act(() => app.showStep());
    act(() => app.hideStep());
    act(() => app.close());
    act(() => app.showMachines());
    const all = ['', `#repo=${first}`, `#view=step&repo=${first}`, `#repo=${first}`, '', '#view=machines'];
    expect(window.entries).toEqual(all);
    window.go(-2);
    expect([app.openKey, app.stepView, app.machinesView]).toEqual([first, false, false]);
    window.go(-1);
    expect([app.openKey, app.stepView]).toEqual([first, true]);
    window.go(-2);
    expect([app.openKey, app.stepView]).toEqual([null, false]);
    window.go(5);
    expect([app.openKey, app.machinesView]).toEqual([null, true]);
    expect(window.entries).toEqual(all);
  });

  it('opens the place of the address once the fleet is read, and keeps it in the address until then', async () => {
    const { app, window, go } = page(`#repo=${second}&view=release&later=1`);
    expect(window.entries).toEqual([`#view=release&repo=${second}&later=1`]);
    expect(app.openKey).toBeNull();
    await go();
    expect([app.openKey, app.releaseView]).toEqual([second, true]);
    expect(window.entries).toEqual([`#view=release&repo=${second}&later=1`]);
  });

  it('shows the overview for a place it does not have, and puts the address right in the same entry', async () => {
    for (const bad of ['#repo=gone.nvim-000000000000', '#view=nope', '#%', '#view=%&repo=x']) {
      const { app, window, go } = page(bad);
      await go();
      expect([app.openKey, app.stepView, app.releaseView, app.machinesView], bad).toEqual([null, false, false, false]);
      expect(window.entries, bad).toEqual(['']);
    }
    const { app, window, go, act } = page('');
    await go();
    act(() => app.open(first));
    window.edit('#repo=gone.nvim-000000000000');
    expect(app.openKey).toBeNull();
    expect(window.entries).toEqual(['', `#repo=${first}`, '']);
  });

  it('leaves the page where it is for a link, which leaves the address', async () => {
    const { app, window, links, go, act } = page('');
    await go();
    act(() => app.open(first));
    window.edit('#commits=alpha.nvim:1111111');
    expect(links).toHaveBeenLastCalledWith('#commits=alpha.nvim:1111111');
    expect(app.openKey).toBe(first);
    expect(window.entries).toEqual(['', `#repo=${first}`, `#repo=${first}`]);
    window.edit('#machine=attic');
    expect([app.openKey, app.machinesView]).toEqual([first, true]);
    expect(window.entries.at(-1)).toBe(`#view=machines&repo=${first}`);
  });

  it('opens a machine a link names over the place of the same address', async () => {
    const { app, window, go } = page(`#repo=${first}&machine=attic`);
    expect(window.entries).toEqual([`#repo=${first}`]);
    await go();
    expect([app.openKey, app.machinesView]).toEqual([first, true]);
    expect(window.entries).toEqual([`#view=machines&repo=${first}`]);
  });

  it('stays with a draft of the editor that has changes, in the page and in the address, until the person answers', async () => {
    const { app, window, go, act } = page('');
    await go();
    act(() => app.open(first));
    const editor = { key: first, dirty: true, exit: null as (() => void) | null };
    app.editor = editor as unknown as App['editor'];
    window.go(-1);
    expect(app.openKey).toBe(first);
    expect(window.location.hash).toBe(`#repo=${first}`);
    // the draft is dropped: the page goes on
    act(() => app.editor?.exit?.());
    expect(app.openKey).toBeNull();
    expect(window.location.hash).toBe('');
  });
});
