import { describe, expect, it } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import repoJson from '../../../crates/testing-hub/tests/fixtures/golden/repo.json';
import { App, TOKEN_KEY, type StorageLike } from './app.svelte';
import { answerOf, targetOf } from './explain';
import { HubSource } from './source';

// Sending the request about a step: the page asks where it would go when a request is shown, sends on a call of
// `stepExplainSend` only, names the step and the kind and never a text, and drops an answer that belongs to a request
// it no longer shows.

const SCHEMA = 'testing-sheet-session/1';
const ev = (event: string, fields: Record<string, unknown> = {}) => ({ schema: SCHEMA, event, ...fields });
const START = ev('start', {
  id: 'ui.float',
  title: ':UI option float',
  engine: 'rpc',
  sizes: [{ rows: 24, cols: 80 }],
  steps: [
    { n: 1, action: 'keys', value: ':UI<CR>' },
    { n: 2, action: 'expect', value: 'x' },
  ],
  headed: false,
  delay_ms: 0,
  breaks: [],
});
const PAUSED = ev('paused', { size: '80x24', n: 1, reason: 'start' });
const READY = { configured: true, data_class: 'internal', provider: 'ollama', model: 'qwen3' };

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

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function hub(target: unknown) {
  const calls: Call[] = [];
  let answer: () => Promise<Response> = () => Promise.resolve(json({ target: { provider: 'ollama', model: 'qwen3' }, text: 'It opens the float.' }));
  // idle while the page starts, as a hub is; the run is there when the test reads it
  const idle = { schema: 1, kind: 'hub.sheet_step', available: true, session: null, running: false, seq: 0, key: null, sheet: null, events: [] as unknown[] };
  const paused = { schema: 1, kind: 'hub.sheet_step', available: true, session: 7, running: true, seq: 3, stop: 1, key: 'k', sheet: 'float', events: [START, ev('size', { size: '80x24', state: 'open' }), PAUSED] };
  let state: Record<string, unknown> = idle;
  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === '/api/testing/events') return new Promise<Response>(() => {});
    if (path === '/api/testing/hello') return json({ instance: 'i', version: '0', engine: { ready: true, problem: null } });
    if (path === '/api/testing/fleet') return json(fleetJson);
    if (path.startsWith('/api/testing/repo?key=')) return json(repoJson);
    if (path.startsWith('/api/testing/finding?key=')) return json({ schema: 'testing-export/1', kind: 'findings', findings: [] });
    if (path.startsWith('/api/testing/sheet-step/sheets?key=')) return json({ schema: 1, kind: 'hub.sheets', sheets: ['float'] });
    if (path === '/api/testing/sheet-step') return json(state);
    if (path.startsWith('/api/testing/sheet-step/')) {
      const method = init?.method ?? 'GET';
      calls.push({ method, path: path.slice('/api/testing/sheet-step/'.length), body: init?.body === undefined ? null : JSON.parse(String(init.body)) });
      if (path.endsWith('/explain-target')) return json(target);
      if (path.endsWith('/explain-send')) return answer();
      if (path.endsWith('/explain-cancel')) return json({ cancelled: true });
      return json(state);
    }
    return json({ error: { code: 'nope', message: 'nope' } }, 404);
  }) as typeof fetch;
  return { fetchFn, calls, json, run: () => (state = paused), answerWith: (next: () => Promise<Response>) => (answer = next) };
}

const line = (seq: number, event: unknown) => ({ event: 'sheet-step', data: JSON.stringify({ session: 7, seq, event }) });
const request = (n: number, kind: string) => ev('explain', { size: '80x24', n, kind, system: 'You explain one step.', prompt: `Sheet ui.float\nQuestion about step ${n}: ${kind}` });

/** A page that follows a paused run and was shown the request about step 1. */
async function shown(target: unknown = READY) {
  const h = hub(target);
  const session = new Memory();
  session.setItem(TOKEN_KEY, 't');
  const app = new App({ hub: new HubSource(h.fetchFn), session, sleep: () => Promise.resolve() });
  await app.start(null);
  h.run();
  await app.readStep();
  await app.onMessage(line(4, request(1, 'what')));
  await settle();
  return { ...h, app };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const sends = (calls: Call[]) => calls.filter((c) => c.path === 'explain-send');

describe('where a request would go', () => {
  it('is a target only when the hub names a class and a provider', () => {
    expect(targetOf({ configured: false })).toEqual({ state: 'off' });
    expect(targetOf({})).toEqual({ state: 'off' });
    expect(targetOf(READY)).toEqual({ state: 'ready', dataClass: 'internal', provider: 'ollama', model: 'qwen3' });
    expect(targetOf({ ...READY, model: null })).toEqual({ state: 'ready', dataClass: 'internal', provider: 'ollama', model: null });
    expect(targetOf({ configured: true, data_class: 'internal', refused: { kind: 'policy', message: 'no' } })).toEqual({ state: 'refused', dataClass: 'internal', kind: 'policy', message: 'no' });
    // sending is set up, but the answer names no provider: nothing to send to
    expect(targetOf({ configured: true, data_class: 'internal' }).state).toBe('refused');
    expect(targetOf({ configured: true, provider: 'ollama' }).state).toBe('refused');
    expect(targetOf('ready').state).toBe('refused');
    expect(targetOf(null).state).toBe('refused');
  });

  it('reads an answer only with its text and its provider', () => {
    expect(answerOf({ target: { provider: 'ollama', model: null }, text: 'x' }, 2, 'watch')).toEqual({ n: 2, kind: 'watch', provider: 'ollama', model: null, text: 'x' });
    expect(answerOf({ target: { provider: 'ollama' }, text: '' }, 1, 'what')?.text).toBe('');
    expect(answerOf({ target: { provider: 'ollama' } }, 1, 'what')).toBeNull();
    expect(answerOf({ text: 'x' }, 1, 'what')).toBeNull();
    expect(answerOf({ target: {}, text: 'x' }, 1, 'what')).toBeNull();
    expect(answerOf(null, 1, 'what')).toBeNull();
  });
});

describe('sending the request about a step', () => {
  it('asks for the target when a request is shown and sends nothing by itself', async () => {
    const { app, calls } = await shown();
    expect(app.stepExplain?.n).toBe(1);
    expect(app.stepTarget).toEqual({ state: 'ready', dataClass: 'internal', provider: 'ollama', model: 'qwen3' });
    expect(calls).toEqual([{ method: 'GET', path: 'explain-target', body: null }]);
    expect(app.stepSent).toBeNull();
    app.stop();
  });

  it('sends on the call, names the step and the kind and no text, and holds the answer', async () => {
    const { app, calls } = await shown();
    await app.stepExplainSend();
    // the request is named by the run and the line that brought it (`line(4, ...)` of `shown`), never by a text
    expect(sends(calls)).toEqual([{ method: 'POST', path: 'explain-send', body: { session: 7, seq: 4, n: 1, kind: 'what' } }]);
    expect(app.stepSent).toEqual({ n: 1, kind: 'what', provider: 'ollama', model: 'qwen3', text: 'It opens the float.' });
    expect(app.stepSending).toBe(false);
    expect(app.stepSendProblem).toBeNull();
    app.stop();
  });

  it('sends nothing while the hub has no target for the request', async () => {
    for (const target of [{ configured: false }, { configured: true, data_class: 'internal', refused: { kind: 'policy', message: 'class internal may not reach claude' } }]) {
      const { app, calls } = await shown(target);
      expect(app.stepTarget.state).not.toBe('ready');
      await app.stepExplainSend();
      expect(sends(calls)).toEqual([]);
      app.stop();
    }
  });

  it('sends once while the answer is on its way', async () => {
    const { app, calls, json, answerWith } = await shown();
    let release: (r: Response) => void = () => {};
    answerWith(() => new Promise<Response>((resolve) => (release = resolve)));
    const first = app.stepExplainSend();
    await settle();
    expect(app.stepSending).toBe(true);
    await app.stepExplainSend();
    expect(sends(calls)).toHaveLength(1);
    release(json({ target: { provider: 'ollama', model: null }, text: 'late' }));
    await first;
    expect(app.stepSent?.text).toBe('late');
    app.stop();
  });

  it('says why no answer came, and nothing when the person ended it', async () => {
    const { app, calls, json, answerWith } = await shown();
    answerWith(() => Promise.resolve(json({ error: { code: 'refused', kind: 'policy', message: 'class internal may not reach claude' } }, 422)));
    await app.stepExplainSend();
    expect(app.stepSent).toBeNull();
    // the words of the hub, without its code in front
    expect(app.stepSendProblem).toBe('class internal may not reach claude');

    let release: (r: Response) => void = () => {};
    answerWith(() => new Promise<Response>((resolve) => (release = resolve)));
    const sending = app.stepExplainSend();
    await settle();
    expect(app.stepSendProblem).toBeNull();
    await app.stepExplainCancel();
    expect(calls.at(-1)).toEqual({ method: 'POST', path: 'explain-cancel', body: { session: 7, seq: 4 } });
    release(json({ error: { code: 'cancelled', kind: 'cancelled', message: 'the request was ended' } }, 409));
    await sending;
    expect(app.stepSending).toBe(false);
    expect(app.stepSent).toBeNull();
    expect(app.stepSendProblem).toBeNull();
    app.stop();
  });

  it('drops an answer that comes after another request is shown, and ends its send in the hub', async () => {
    const { app, calls, json, answerWith } = await shown();
    let release: (r: Response) => void = () => {};
    answerWith(() => new Promise<Response>((resolve) => (release = resolve)));
    const sending = app.stepExplainSend();
    await settle();
    // the run built another request meanwhile (a second window asked): the page shows that one
    await app.onMessage(line(5, request(2, 'watch')));
    expect(app.stepSending).toBe(false);
    // no button is left to end the send of the request before: the page ended it, by its name
    expect(calls.filter((c) => c.path === 'explain-cancel')).toEqual([{ method: 'POST', path: 'explain-cancel', body: { session: 7, seq: 4 } }]);
    release(json({ target: { provider: 'ollama', model: null }, text: 'about step 1' }));
    await sending;
    expect(app.stepExplain?.n).toBe(2);
    expect(app.stepSent).toBeNull();
    app.stop();
  });

  it('ends the send under way when the person asks another question', async () => {
    const { app, calls, answerWith } = await shown();
    answerWith(() => new Promise<Response>(() => {}));
    void app.stepExplainSend();
    await settle();
    await app.stepExplainAsk(1, 'watch');
    expect(calls.map((c) => c.path)).toContain('explain-cancel');
    expect(app.stepSending).toBe(false);
    expect(app.stepExplain).toBeNull();
    app.stop();
  });
});
