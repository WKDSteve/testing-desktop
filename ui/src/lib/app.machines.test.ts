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
    if (path === '/api/testing/machines') {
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
    expect(asked).toEqual(['/api/testing/machines']);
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
});
