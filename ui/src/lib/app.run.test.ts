import { describe, expect, it } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import repoJson from '../../../crates/testing-hub/tests/fixtures/golden/repo.json';
import { App, RUN_POLL_MS, TOKEN_KEY, type StorageLike } from './app.svelte';
import { fileTextProblem, runFrom } from './run';
import { HubSource } from './source';

// A run through the engine on the page: a start is a POST with exactly the body the hub takes, the page follows the
// run until it ends and then reads the repository again; a file text the hub would refuse is not sent.

const KEY = 'alpha.nvim-356bf237c7fc';

class Memory implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

function hub() {
  const posts: { path: string; body: unknown }[] = [];
  let repoReads = 0;
  // the answers of cases/changed: the results the engine kept grow by one with each run of a list that ended
  let changedReads = 0;
  let listsEnded = 0;
  let polls = 0;
  let run: Record<string, unknown> | null = null;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === '/api/testing/events') return new Promise<Response>(() => {});
    if (path === '/api/testing/hello') return json({ instance: 'i', version: '0', engine: { ready: true, problem: null } });
    if (path === '/api/testing/fleet') return json(fleetJson);
    if (path.startsWith('/api/testing/repo?key=')) {
      repoReads += 1;
      return json(repoJson);
    }
    if (path.startsWith('/api/testing/finding?key=')) return json({ schema: 'testing-export/1', kind: 'findings', findings: [] });
    if (path.startsWith('/api/testing/sheet-step/sheets?key=')) return json({ schema: 1, kind: 'hub.sheets', sheets: [] });
    if (path.startsWith('/api/testing/cases?key=')) return json({ schema: 1, kind: 'hub.cases', files: [] });
    if (path.startsWith('/api/testing/cases/changed?key=')) {
      changedReads += 1;
      const results = Array.from({ length: listsEnded }, (_, i) => ({
        file: `c${i}.case.json`,
        id: `c${i}`,
        status: 'fail',
        ts: '2026-12-07T10:00:00Z',
        message: 'red',
        duration_ms: 12,
      }));
      return json({ schema: 1, kind: 'hub.cases-changed', files: [], results });
    }
    if (path === '/api/testing/run' && init?.method !== 'POST') {
      polls += 1;
      // The run ends at the second look.
      if (run?.['running'] && polls >= 2) {
        if (run['what'] === 'list') listsEnded += 1;
        run = { ...run, running: false, exit: 1, verdict: 'red', output: '<path>/x_spec.lua:3: red' };
      }
      return json({ schema: 1, kind: 'hub.run', available: true, run });
    }
    if (path === '/api/testing/run/start' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { key: string; file?: string };
      posts.push({ path, body });
      if (run?.['running']) return json({ error: { code: 'busy', message: 'a run (suite) of x is under way' } }, 409);
      run = { id: 1, key: body.key, what: body.file ? 'file' : 'suite', file: body.file ?? null, running: true, exit: null, verdict: null, output: '' };
      polls = 0;
      return json({ schema: 1, kind: 'hub.run', available: true, run }, 202);
    }
    if (path === '/api/testing/run/list' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { key: string; list: string };
      posts.push({ path, body });
      if (body.list === 'gone.list.json') return json({ error: { code: 'no_list', message: 'no such execution list' } }, 404);
      run = { id: 3, key: body.key, what: 'list', list: body.list, running: true, exit: null, verdict: null, output: '' };
      polls = 0;
      return json({ schema: 1, kind: 'hub.run', available: true, run }, 202);
    }
    if (path === '/api/testing/run/abort' && init?.method === 'POST') {
      posts.push({ path, body: JSON.parse(String(init.body)) as unknown });
      if (!run?.['running']) return json({ error: { code: 'not_running', message: 'no run is under way' } }, 409);
      // The hub ends it: the next look finds it stopped.
      const stopped = { ...run, running: false, exit: null, verdict: 'stopped' };
      const answer = json({ schema: 1, kind: 'hub.run', available: true, run }, 202);
      run = stopped;
      polls = -10;
      return answer;
    }
    return json({ error: { code: 'nope', message: 'nope' } }, 404);
  }) as typeof fetch;
  return { fetchFn, posts, repoReads: () => repoReads, changedReads: () => changedReads, setRun: (r: Record<string, unknown> | null) => (run = r) };
}

async function opened() {
  const h = hub();
  const session = new Memory();
  session.setItem(TOKEN_KEY, 't');
  const sleeps: number[] = [];
  const app = new App({
    hub: new HubSource(h.fetchFn),
    session,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  });
  await app.start(null);
  await app.open(KEY);
  return { ...h, app, sleeps };
}

describe('a run through the engine on the page', () => {
  it('starts the suite of the open repository and follows it to its verdict', async () => {
    const { app, posts, repoReads, sleeps } = await opened();
    const before = repoReads();
    await app.runStart();
    expect(posts).toEqual([{ path: '/api/testing/run/start', body: { key: KEY } }]);
    // The follower runs on its own; let it finish.
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(app.run?.running).toBe(false);
    expect(app.run?.verdict).toBe('red');
    expect(app.run?.output).toBe('<path>/x_spec.lua:3: red');
    expect(sleeps.every((ms) => ms === RUN_POLL_MS)).toBe(true);
    expect(repoReads()).toBeGreaterThan(before);
  });

  it('sends a file text only when the hub would take it, and trimmed', async () => {
    const { app, posts } = await opened();
    await app.runStart('../etc');
    await app.runStart('--trust');
    await app.runStart('   ');
    expect(posts).toEqual([]);
    await app.runStart('  config ');
    expect(posts).toEqual([{ path: '/api/testing/run/start', body: { key: KEY, file: 'config' } }]);
  });

  it('says why a start was refused', async () => {
    const { app, setRun } = await opened();
    setRun({ id: 9, key: 'other-0123456789ab', what: 'suite', running: true });
    await app.runStart();
    expect(app.runFailure).toContain('under way');
  });

  it('runs an execution list with its key and name, follows it, and says why a start was refused', async () => {
    const { app, posts } = await opened();
    expect(await app.runList('smoke.list.json')).toBe(true);
    expect(posts).toEqual([{ path: '/api/testing/run/list', body: { key: KEY, list: 'smoke.list.json' } }]);
    expect(app.run?.what).toBe('list');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(app.run?.running).toBe(false);
    expect(await app.runList('gone.list.json')).toBe(false);
    expect(app.runFailure).toBe('no_list: no such execution list');
  });

  it('has the open editor read the results the engine kept once a run of a list ended', async () => {
    const { app, changedReads } = await opened();
    await app.showEditor();
    const editor = app.editor;
    expect(editor).not.toBeNull();
    await new Promise((r) => setTimeout(r, 0));
    expect(editor?.results).toEqual([]);
    const before = changedReads();
    expect(await app.runList('smoke.list.json')).toBe(true);
    for (let i = 0; i < 5 && app.run?.running; i++) await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(app.run?.running).toBe(false);
    expect(changedReads()).toBe(before + 1);
    expect(editor?.lastOf('c0.case.json')).toEqual({
      file: 'c0.case.json',
      id: 'c0',
      status: 'fail',
      ts: '2026-12-07T10:00:00Z',
      message: 'red',
      durationMs: 12,
    });
  });

  it('aborts the run under way with a body that names nothing, and follows it to stopped', async () => {
    const h = hub();
    h.setRun({ id: 3, key: KEY, what: 'suite', running: true });
    const session = new Memory();
    session.setItem(TOKEN_KEY, 't');
    // The follower of the run that was found sleeps until the test lets it go on.
    let wake: () => void = () => {};
    const app = new App({ hub: new HubSource(h.fetchFn), session, sleep: () => new Promise<void>((r) => (wake = r)) });
    await app.start(null);
    await app.open(KEY);
    expect(app.run?.running).toBe(true);
    await app.runAbort();
    expect(h.posts).toEqual([{ path: '/api/testing/run/abort', body: {} }]);
    wake();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(app.run?.running).toBe(false);
    expect(app.run?.verdict).toBe('stopped');
    expect(app.runFailure).toBeNull();
    // Nothing runs any more: nothing is sent.
    await app.runAbort();
    expect(h.posts).toHaveLength(1);
  });

  it('reads where the run stands when it ended before the abort came, and says no failure', async () => {
    const h = hub();
    h.setRun({ id: 3, key: KEY, what: 'suite', running: true });
    const session = new Memory();
    session.setItem(TOKEN_KEY, 't');
    const app = new App({ hub: new HubSource(h.fetchFn), session, sleep: () => new Promise<void>(() => {}) });
    await app.start(null);
    await app.open(KEY);
    // The run ends by itself; the page has not looked yet.
    h.setRun({ id: 3, key: KEY, what: 'suite', running: false, exit: 0, verdict: 'green' });
    await app.runAbort();
    expect(app.runFailure).toBeNull();
    expect(app.run?.running).toBe(false);
  });

  it('asks nothing about a run while the page is in the background, and looks again when it is back', async () => {
    const h = hub();
    h.setRun({ id: 3, key: KEY, what: 'suite', running: true });
    const session = new Memory();
    session.setItem(TOKEN_KEY, 't');
    let asks = 0;
    const counting = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/testing/run' && init?.method !== 'POST') asks += 1;
      return h.fetchFn(input, init);
    }) as typeof fetch;
    let hidden = true;
    let show: () => void = () => {};
    const app = new App({
      hub: new HubSource(counting),
      session,
      sleep: () => Promise.resolve(),
      whenVisible: () => (hidden ? new Promise<void>((r) => (show = r)) : Promise.resolve()),
    });
    const settle = async () => {
      for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    };
    await app.start(null);
    await app.open(KEY);
    await settle();
    const known = asks;
    // The sleep is over, the page is in the background: the follower waits, however long that takes.
    await settle();
    expect(asks).toBe(known);
    expect(app.run?.running).toBe(true);
    // The page comes back: it looks at once, and follows the run to its end.
    hidden = false;
    show();
    await settle();
    expect(asks).toBeGreaterThan(known);
    expect(app.run?.running).toBe(false);
  });

  it('learns of a run under way when a repository is opened', async () => {
    const h = hub();
    h.setRun({ id: 3, key: KEY, what: 'task', task: 'alpha.nvim/try-it', running: true });
    const session = new Memory();
    session.setItem(TOKEN_KEY, 't');
    const app = new App({ hub: new HubSource(h.fetchFn), session, sleep: () => Promise.resolve() });
    await app.start(null);
    await app.open(KEY);
    expect(app.run?.what).toBe('task');
    expect(app.run?.task).toBe('alpha.nvim/try-it');
  });
});

describe('the state of a run', () => {
  it('takes what is of its form and leaves out the rest', () => {
    expect(runFrom(null)).toEqual({ available: false, run: null });
    expect(runFrom({ available: true, run: null })).toEqual({ available: true, run: null });
    const s = runFrom({ available: true, run: { id: 2, key: 'k', what: 'weird', running: false, exit: 0, verdict: 'green', output: 7 } });
    expect(s.run).toEqual({ id: 2, key: 'k', what: 'other', file: null, task: null, list: null, cases: null, running: false, verdict: 'green', exit: 0, output: '', block: null });
    // What became of the task's block: the engine's word and whether it stands; nothing that is not a plain word.
    const block = (b: unknown, running = false) => runFrom({ run: { what: 'task', running, block: b } }).run?.block;
    expect(block({ outcome: 'failed', written: false })).toEqual({ outcome: 'failed', written: false });
    // Green sheets and a task that was not written is a verdict of its own, not red.
    expect(runFrom({ run: { what: 'task', running: false, exit: 1, verdict: 'not_written' } }).run?.verdict).toBe('not_written');
    expect(block({ outcome: 'changed', written: true })).toEqual({ outcome: 'changed', written: true });
    expect(block({ outcome: 'changed', written: 'yes' })).toEqual({ outcome: 'changed', written: false });
    for (const bad of [null, 'changed', [], { outcome: '<b>' }, { outcome: 7 }, { written: true }]) expect(block(bad)).toBeNull();
    expect(block({ outcome: 'changed', written: true }, true)).toBeNull();
    // A verdict of a run that still runs is none.
    expect(runFrom({ run: { running: true, verdict: 'green' } }).run?.verdict).toBeNull();
    expect(runFrom({ run: { running: false, verdict: 'purple' } }).run?.verdict).toBeNull();
  });

  it('takes the cases of a run of a list that ended, each with a word of the contract', () => {
    const cases = [{ id: 'a', status: 'pass' }, { id: 'b', status: 'fail' }, { id: 'c', status: 'maybe' }, { status: 'pass' }, 'x', { id: 'd', status: 'skip' }];
    const ended = runFrom({ run: { what: 'list', list: 'smoke.list.json', running: false, verdict: 'red', cases } }).run;
    expect(ended?.what).toBe('list');
    expect(ended?.list).toBe('smoke.list.json');
    expect(ended?.cases).toEqual([
      { id: 'a', status: 'pass' },
      { id: 'b', status: 'fail' },
      { id: 'd', status: 'skip' },
    ]);
    expect(runFrom({ run: { what: 'list', running: true, cases } }).run?.cases).toBeNull();
    expect(runFrom({ run: { what: 'list', running: false, cases: 'x' } }).run?.cases).toBeNull();
  });

  it('checks a file text as the hub does', () => {
    expect(fileTextProblem('config')).toBeNull();
    expect(fileTextProblem('sub/dir_spec.lua')).toBeNull();
    expect(fileTextProblem('')).toBe('empty');
    expect(fileTextProblem('x'.repeat(101))).toBe('too_long');
    for (const bad of ['-x', '.x', '/x', 'a/../b', 'a b', 'a;b', 'ä']) expect(fileTextProblem(bad), bad).toBe('not_plain');
  });
});

describe('a run a link asks for', () => {
  async function started() {
    const h = hub();
    const session = new Memory();
    session.setItem(TOKEN_KEY, 't');
    const app = new App({ hub: new HubSource(h.fetchFn), session, sleep: () => Promise.resolve() });
    return { ...h, app };
  }

  it('is offered once the fleet has its repository, and starts nothing before the person confirms', async () => {
    const { app, posts } = await started();
    app.offerRun({ key: KEY, file: 'config' });
    // not before the fleet is read
    expect(app.runOfferName).toBeNull();
    await app.start(null);
    expect(app.runOfferName).toBe('alpha.nvim');
    expect(posts).toEqual([]);
    await app.confirmRunOffer();
    expect(app.openKey).toBe(KEY);
    expect(posts).toEqual([{ path: '/api/testing/run/start', body: { key: KEY, file: 'config' } }]);
    expect(app.runOffer).toBeNull();
  });

  it('starts the run as soon as the repository is open, not after its sheets are read', async () => {
    const h = hub();
    const session = new Memory();
    session.setItem(TOKEN_KEY, 't');
    // the sheets of the repository take as long as they like
    const slow = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith('/api/testing/sheet-step/sheets?key=') ? new Promise<Response>(() => {}) : h.fetchFn(input, init)) as typeof fetch;
    const app = new App({ hub: new HubSource(slow), session, sleep: () => Promise.resolve() });
    await app.start(null);
    app.offerRun({ key: KEY, file: null });
    void app.confirmRunOffer();
    for (let i = 0; i < 20 && h.posts.length === 0; i++) await new Promise((r) => setTimeout(r, 0));
    expect(h.posts).toEqual([{ path: '/api/testing/run/start', body: { key: KEY } }]);
  });

  it('runs the suite when the link names no file', async () => {
    const { app, posts } = await started();
    await app.start(null);
    app.offerRun({ key: KEY, file: null });
    await app.confirmRunOffer();
    expect(posts).toEqual([{ path: '/api/testing/run/start', body: { key: KEY } }]);
  });

  it('is dropped without a request when the person does not start it', async () => {
    const { app, posts } = await started();
    await app.start(null);
    app.offerRun({ key: KEY, file: null });
    app.dismissRunOffer();
    expect(app.runOfferName).toBeNull();
    await app.confirmRunOffer();
    expect(posts).toEqual([]);
  });

  it('offers and starts nothing for a key the fleet does not know', async () => {
    const { app, posts } = await started();
    await app.start(null);
    app.offerRun({ key: 'unknown.nvim-0123456789ab', file: null });
    expect(app.runOfferName).toBeNull();
    await app.confirmRunOffer();
    expect(posts).toEqual([]);
    expect(app.openKey).toBeNull();
  });

  it('keeps an offer when a later address holds none, and takes a later one in its place', async () => {
    const { app } = await started();
    await app.start(null);
    app.offerRun({ key: KEY, file: 'a' });
    app.offerRun(null);
    expect(app.runOffer).toEqual({ key: KEY, file: 'a' });
    app.offerRun({ key: KEY, file: 'b' });
    expect(app.runOffer).toEqual({ key: KEY, file: 'b' });
  });
});
