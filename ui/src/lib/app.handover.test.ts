import { describe, expect, it } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import repoJson from '../../../crates/testing-hub/tests/fixtures/golden/repo.json';
import { App, TOKEN_KEY, type StorageLike } from './app.svelte';
import { HubSource } from './source';

// A finding handed to tasks-desktop, on the page's side of the hub (`handover`, `handover/open`): what the page keeps
// of the hub's answers, and that it sends an id of a task only when it is one.

const KEY = 'alpha.nvim-356bf237c7fc';
const FP = '87cb590a26d45ba9';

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

/** A hub whose answers to `handover` are taken from `answers` in turn (the last one stays). */
async function opened(answers: (Record<string, unknown> | number)[], open: Record<string, unknown> | number = { opened: 'intent' }) {
  const posts: { path: string; body: unknown }[] = [];
  let reads = 0;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const refused = (status: number, code: string) => json({ error: { code, message: code } }, status);
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === '/api/testing/events') return new Promise<Response>(() => {});
    if (path === '/api/testing/hello') return json({ instance: 'i', version: '0', engine: { ready: true, problem: null } });
    if (path === '/api/testing/fleet') return json(fleetJson);
    if (path.startsWith('/api/testing/repo?key=')) return json(repoJson);
    if (path === `/api/testing/handover?key=${KEY}`) {
      const answer = answers[Math.min(reads, answers.length - 1)] ?? 404;
      reads += 1;
      return typeof answer === 'number' ? refused(answer, 'nope') : json(answer);
    }
    if (path === '/api/testing/handover/open' && init?.method === 'POST') {
      posts.push({ path, body: JSON.parse(String(init.body)) });
      return typeof open === 'number' ? refused(open, open === 404 ? 'not_installed' : 'open_failed') : json(open);
    }
    return refused(404, 'nope');
  }) as typeof fetch;
  const session = new Memory();
  session.setItem(TOKEN_KEY, 't');
  const app = new App({ hub: new HubSource(fetchFn), session, sleep: () => new Promise<void>(() => {}) });
  await app.start(null);
  await app.open(KEY);
  return { app, posts };
}

const LINKED = { tasks_app: { installed: true, running: true }, rules_app: { installed: true, running: true }, links: { [FP]: [{ id: 'alpha.nvim/fix-adds', status: 'open' }] }, why: null };
const BUSY = { tasks_app: { installed: true, running: false }, links: null, why: 'busy' };

describe('what the page keeps of a hand-over', () => {
  it('keeps the task of a finding when the hub could not ask the next time, and takes what is new besides', async () => {
    const { app } = await opened([LINKED, BUSY]);
    await app.readHandover();
    expect(app.handover?.links?.get(FP)).toEqual([{ id: 'alpha.nvim/fix-adds', status: 'open' }]);
    await app.readHandover();
    expect(app.handover?.links?.get(FP)).toEqual([{ id: 'alpha.nvim/fix-adds', status: 'open' }]);
    expect(app.handover?.tasksApp).toEqual({ installed: true, running: false });
  });

  it('says nothing of tasks when the hub never could ask, and keeps what it has when the hub does not answer', async () => {
    const never = await opened([BUSY]);
    await never.app.readHandover();
    expect(never.app.handover?.links).toBeNull();
    const gone = await opened([LINKED, 500]);
    await gone.app.readHandover();
    await gone.app.readHandover();
    expect(gone.app.handover?.links?.has(FP)).toBe(true);
    // a hub without the route (an older one, a phone): nothing, and the page only copies
    const old = await opened([403]);
    await old.app.readHandover();
    expect(old.app.handover).toBeNull();
  });

  it('asks the hub to open tasks-desktop with nothing or with the id of a task, and with nothing that is none', async () => {
    const { app, posts } = await opened([LINKED], { opened: 'task' });
    expect(await app.openTasks('alpha.nvim/fix-adds')).toBe('task');
    expect(await app.openTasks()).toBe('task');
    for (const id of ['../../escape', 'a/b c', 'a/b/c', '']) expect(await app.openTasks(id)).toBe('failed');
    expect(posts.map((p) => p.body)).toEqual([{ task: 'alpha.nvim/fix-adds' }, {}]);
  });

  it('asks the hub for a rule only by an id in the form of a rule id', async () => {
    const { app, posts } = await opened([LINKED], { opened: 'rule' });
    await app.readHandover();
    expect(app.handover?.rulesApp).toEqual({ installed: true, running: true });
    expect(await app.openRule('LUA-01')).toBe('rule');
    for (const id of ['luacheck', 'lua-01', '--rule', 'LUA-01/../x', 'LUA-00001', '']) expect(await app.openRule(id)).toBe('failed');
    expect(posts.map((p) => p.body)).toEqual([{ rule: 'LUA-01' }]);
    expect(await (await opened([LINKED], 404)).app.openRule('LUA-01')).toBe('not_installed');
    // an answer for a task is none for a rule
    expect(await (await opened([LINKED], { opened: 'task' })).app.openRule('LUA-01')).toBe('failed');
    // an older hub says nothing of rules-desktop: the page then shows the rule as text
    const old = await opened([BUSY]);
    await old.app.readHandover();
    expect(old.app.handover?.rulesApp).toBeNull();
  });

  it('tells a missing tasks-desktop from one that could not be started, and an answer it does not know from both', async () => {
    expect(await (await opened([LINKED], 404)).app.openTasks()).toBe('not_installed');
    expect(await (await opened([LINKED], 502)).app.openTasks()).toBe('failed');
    expect(await (await opened([LINKED], { opened: 'everything' })).app.openTasks()).toBe('failed');
    expect(await (await opened([LINKED], { opened: 'page' })).app.openTasks()).toBe('page');
  });
});
