// The tab Machines on the page: it reads the hub's route `machines`, keeps what it read when a later read fails, and
// is left by every other view.
import { describe, expect, it, vi } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import { App, TOKEN_KEY, type StorageLike } from './app.svelte';
import { HubSource } from './source';

class Memory implements StorageLike {
  map = new Map<string, string>([[TOKEN_KEY, 't']]);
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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const good = {
  kind: 'hub.machines',
  status: 'ok',
  stale: false,
  fetched: 1_798_052_400,
  machines: [{ id: 'box1', state: 'asleep', stats: { runs_7d: 3, busy_s_7d: 600, green_7d: 3 } }],
};

/** A page on a hub whose `machines` answers are taken from `answers`, one per ask; the paths asked are kept. */
async function started(answers: (() => Response)[]): Promise<{ app: App; asked: string[] }> {
  const asked: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === '/api/testing/events') return new Promise<Response>(() => {});
    if (path === '/api/testing/hello') return json({ instance: 'i', version: '0', engine: { ready: true, problem: null } });
    if (path === '/api/testing/fleet') return json(fleetJson);
    if (path.startsWith('/api/testing/machines')) {
      asked.push(path);
      const next = answers.shift();
      return next ? next() : json({ error: { code: 'nope', message: 'nope' } }, 404);
    }
    return json({ error: { code: 'nope', message: 'nope' } }, 404);
  }) as typeof fetch;
  const app = new App({ hub: new HubSource(fetchFn), session: new Memory(), sleep: () => Promise.resolve() });
  await app.start(null);
  return { app, asked };
}

describe('the machines on the page', () => {
  it('reads the machines when the tab opens and shows what the hub said', async () => {
    const { app, asked } = await started([() => json(good)]);
    expect(app.hasMachines).toBe(true);
    app.showMachines();
    await vi.waitFor(() => expect(app.machines).not.toBeNull());
    expect(app.machinesView).toBe(true);
    expect(asked).toEqual(['/api/testing/machines?days=30']);
    expect(app.machines?.status).toBe('ok');
    expect(app.machines?.machines[0]?.id).toBe('box1');
    app.stop();
  });

  it('keeps the list it read when a later read fails, and says why in a word of the hub', async () => {
    const { app } = await started([() => json(good), () => json({ ...good, status: 'timeout', stale: true }), () => json({ error: { code: 'x', message: 'down' } }, 502)]);
    await app.readMachines();
    await app.readMachines();
    expect(app.machines?.status).toBe('timeout');
    expect(app.machines?.stale).toBe(true);
    expect(app.machines?.machines).toHaveLength(1);
    await app.readMachines();
    // the hub itself could not be asked: the list stays, the failure is said next to it
    expect(app.machines?.machines).toHaveLength(1);
    expect(app.machinesFailure).toContain('x');
    app.stop();
  });

  it('is left by every other view', async () => {
    const { app } = await started([() => json(good), () => json(good), () => json(good)]);
    app.showMachines();
    await vi.waitFor(() => expect(app.machines).not.toBeNull());
    app.showStep();
    expect(app.machinesView).toBe(false);
    app.showMachines();
    app.showRelease();
    expect(app.machinesView).toBe(false);
    app.showMachines();
    app.close();
    expect(app.machinesView).toBe(false);
    app.stop();
  });

  const month = { ...good, days: 30, tz: '+01:00', machines: [{ id: 'box1', state: 'online', history: { totals: { runs: 3 } } }] };

  it('asks for another period, and keeps the figures it has when the hub never read that one', async () => {
    const { app, asked } = await started([() => json(month), () => json({ ...good, status: 'timeout', stale: false, fetched: null, machines: [], days: 90 })]);
    await app.readMachines();
    app.setPeriod(90);
    await vi.waitFor(() => expect(app.machines?.status).toBe('timeout'));
    expect(asked).toEqual(['/api/testing/machines?days=30', '/api/testing/machines?days=90']);
    // the figures are said to be of the period they are of
    expect(app.machines).toMatchObject({ stale: true, days: 30, fetched: good.fetched });
    expect(app.machines?.machines[0]?.history?.totals.runs).toBe(3);
    app.stop();
  });

  it('asks the machines themselves only on demand, and a focus of the window does not take its place', async () => {
    const { app, asked } = await started([() => json(month), () => json(month), () => json(month)]);
    app.showMachines();
    await vi.waitFor(() => expect(app.machines).not.toBeNull());
    const asking = app.readMachines(true);
    expect(app.machinesAsking).toBe(true);
    await app.readMachines();
    await asking;
    expect(app.machinesAsking).toBe(false);
    expect(asked).toEqual(['/api/testing/machines?days=30', '/api/testing/machines?days=30&refresh=1']);
    app.stop();
  });

  it('opens the page of a machine from anywhere, and the tab always starts with all of them', async () => {
    const { app } = await started([() => json(month), () => json(month), () => json(month)]);
    app.showMachine('box1');
    expect([app.machinesView, app.machineOpen]).toEqual([true, 'box1']);
    app.showMachines();
    expect(app.machineOpen).toBeNull();
    app.showMachine('box1');
    app.close();
    expect([app.machinesView, app.machineOpen]).toEqual([false, null]);
    app.stop();
  });
});

describe('a list of runs', () => {
  const page = (repo: string, next: string | null) => ({ kind: 'hub.machine-runs', status: 'ok', runs: [{ kind: 'ci', repo }], next });

  it('adds the next page below, with the cursor and the same question', async () => {
    const { app, asked } = await started([() => json(page('a', '2-x')), () => json(page('b', null)), () => json({}, 502)]);
    const list = app.machineRunList();
    await list.ask({ machine: 'box1', day: '2026-01-10' });
    await list.more();
    expect(list.runs.map((r) => r.repo)).toEqual(['a', 'b']);
    await list.more();
    expect(asked).toEqual(['/api/testing/machines/runs?machine=box1&day=2026-01-10', '/api/testing/machines/runs?machine=box1&day=2026-01-10&cursor=2-x']);
    // another question: the old rows are gone at once, a failure is said
    await list.ask({ repo: 'x.nvim' });
    expect(list.runs).toEqual([]);
    expect(list.failure).not.toBeNull();
    app.stop();
  });

  it('never shows the answer to an older question', async () => {
    let release: (r: Response) => void = () => {};
    const slow = new Promise<Response>((r) => (release = r));
    const { app } = await started([() => slow as unknown as Response, () => json(page('new', null))]);
    const list = app.machineRunList();
    const first = list.ask({ machine: 'box1' });
    await list.ask({ machine: 'box2' });
    release(json(page('old', null)));
    await first;
    expect(list.runs.map((r) => r.repo)).toEqual(['new']);
    expect(list.busy).toBe(false);
    app.stop();
  });
});
