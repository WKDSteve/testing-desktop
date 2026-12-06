import { describe, expect, it } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import repoJson from '../../../crates/testing-hub/tests/fixtures/golden/repo.json';
import { App, TOKEN_KEY, type StorageLike } from './app.svelte';
import { HubSource } from './source';

// Leaving the editor of the test cases (back to the repository, the overview, another repository) with changes in the
// draft asks first: they are never dropped without the person's word.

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

/** A hub with a fleet and a repository; the routes of the editor answer that they are not there (the draft is set by hand). */
function hub(): typeof fetch {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === '/api/testing/events') return new Promise<Response>(() => {});
    if (path === '/api/testing/hello') return json({ instance: 'i', version: '0', engine: { ready: true, problem: null } });
    if (path === '/api/testing/fleet') return json(fleetJson);
    if (path.startsWith('/api/testing/repo?key=')) return json(repoJson);
    if (path.startsWith('/api/testing/finding?key=')) return json({ schema: 'testing-export/1', kind: 'findings', findings: [] });
    return json({ error: { code: 'nope', message: 'nope' } }, 404);
  }) as typeof fetch;
}

async function inEditor() {
  const session = new Memory();
  session.setItem(TOKEN_KEY, 't');
  const app = new App({ hub: new HubSource(hub()), session, sleep: () => Promise.resolve() });
  await app.start(null);
  const key = app.fleet!.repos[0]!.key;
  await app.open(key);
  await app.showEditor();
  expect(app.editor?.key).toBe(key);
  return { app, key };
}

describe('leaving the editor', () => {
  it('without changes it just goes', async () => {
    const { app } = await inEditor();
    app.hideEditor();
    expect(app.editor).toBeNull();
  });

  it('back to the repository with changes asks; stay keeps the draft, drop goes', async () => {
    const { app } = await inEditor();
    const editor = app.editor!;
    editor.dirty = true;
    app.hideEditor();
    expect(app.editor).toBe(editor);
    expect(editor.exit).not.toBeNull();
    await editor.leave('stay');
    expect(app.editor).toBe(editor);
    expect(editor.dirty).toBe(true);
    expect(editor.exit).toBeNull();
    app.hideEditor();
    await editor.leave('drop');
    expect(app.editor).toBeNull();
  });

  it('to the overview with changes asks, and the editor comes to the front', async () => {
    const { app, key } = await inEditor();
    app.editor!.dirty = true;
    app.stepView = true;
    app.close();
    expect(app.openKey).toBe(key);
    expect(app.editor).not.toBeNull();
    expect(app.stepView).toBe(false);
    await app.editor!.leave('drop');
    expect(app.openKey).toBeNull();
    expect(app.editor).toBeNull();
  });

  it('to another repository with changes asks, and opens it on drop', async () => {
    const { app, key } = await inEditor();
    const other = app.fleet!.repos.find((r) => r.key !== key)!.key;
    app.editor!.dirty = true;
    await app.open(other);
    expect(app.openKey).toBe(key);
    expect(app.editor?.key).toBe(key);
    await app.editor!.leave('drop');
    await Promise.resolve();
    expect(app.editor).toBeNull();
    await expect.poll(() => app.openKey).toBe(other);
  });

  it('a lost session drops the editor without asking', async () => {
    const { app } = await inEditor();
    app.editor!.dirty = true;
    await app.signOut();
    expect(app.editor).toBeNull();
  });
});
