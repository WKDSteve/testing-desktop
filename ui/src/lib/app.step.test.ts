import { describe, expect, it } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import repoJson from '../../../crates/testing-hub/tests/fixtures/golden/repo.json';
import { App, TOKEN_KEY, type StorageLike } from './app.svelte';
import { HubSource } from './source';

// The stepped run on the page: what the hub answers and what the stream brings become one state; a start and a
// command are POSTs with exactly the body the hub takes; a line of another run reads the state whole.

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

interface Post {
  path: string;
  body: unknown;
}

/** A hub with a stepped run: its state document is what the tests make it; every POST is kept. */
function hub() {
  const posts: Post[] = [];
  // a start the hub answers only once this is resolved, as it answers with the first event of the run
  let holdStart: Promise<void> | null = null;
  let state: Record<string, unknown> = { schema: 1, kind: 'hub.sheet_step', available: true, session: null, running: false, seq: 0, key: null, sheet: null, events: [] };
  let stateReads = 0;
  // the run reaches its first stop after the answer of the start, as the stream or a read of the state tells a page
  let stopOnRead = false;
  // the hub's answer to the next command that sends the run on: another window gave it first
  let stale = false;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === '/api/testing/events') return new Promise<Response>(() => {});
    if (path === '/api/testing/hello') return json({ instance: 'i', version: '0', engine: { ready: true, problem: null } });
    if (path === '/api/testing/fleet') return json(fleetJson);
    if (path.startsWith('/api/testing/repo?key=')) return json(repoJson);
    if (path.startsWith('/api/testing/finding?key=')) return json({ schema: 'testing-export/1', kind: 'findings', findings: [] });
    if (path.startsWith('/api/testing/sheet-step/sheets?key=')) return json({ schema: 1, kind: 'hub.sheets', sheets: ['float', 'smoke'] });
    if (path === '/api/testing/sheet-step') {
      stateReads += 1;
      if (stopOnRead && state['running'] === true && state['stop'] === undefined) {
        state = { ...state, seq: 3, stop: 1, events: [...(state['events'] as unknown[]), ev('paused', { size: '80x24', n: 1, reason: 'start' })] };
      }
      return json(state);
    }
    if (init?.method === 'POST') {
      posts.push({ path, body: JSON.parse(String(init.body)) });
      if (path === '/api/testing/sheet-step/start') {
        if (holdStart) await holdStart;
        const body = JSON.parse(String(init.body)) as { sheet?: string; case?: string };
        if (body.sheet === 'refused' || body.case === 'refused.case.json') return json({ error: { code: 'refused', message: 'refused on the workstation', exit: 2 } }, 422);
        state = { ...state, session: 7, running: true, seq: 2, key: 'alpha.nvim-356bf237c7fc', sheet: body.sheet ?? body.case, events: [START, ev('size', { size: '80x24', state: 'open' })] };
        return json(state);
      }
      if (path === '/api/testing/sheet-step/command') {
        if (stale) {
          stale = false;
          return json({ error: { code: 'stale', message: 'the run does not wait for this command at this stop any more' } }, 409);
        }
        return json(state);
      }
    }
    return json({ error: { code: 'nope', message: 'nope' } }, 404);
  }) as typeof fetch;
  return {
    fetchFn,
    posts,
    stateReads: () => stateReads,
    setState: (s: Record<string, unknown>) => (state = s),
    stopOnRead: (on: boolean) => (stopOnRead = on),
    staleOnce: () => (stale = true),
    holdStart: (p: Promise<void> | null) => (holdStart = p),
  };
}

async function started() {
  const h = hub();
  const session = new Memory();
  session.setItem(TOKEN_KEY, 't');
  const app = new App({ hub: new HubSource(h.fetchFn), session, sleep: () => Promise.resolve() });
  await app.start(null);
  return { ...h, app };
}

/** A line of the stream; a stop (`paused`, `ask`) comes with the number the hub counts for it. */
const line = (session: number, seq: number, event: unknown, stop?: number) => ({
  event: 'sheet-step',
  data: JSON.stringify(stop === undefined ? { session, seq, event } : { session, seq, stop, event }),
});

describe('the stepped run on the page', () => {
  it('lists the sheets of the open repository and starts one with its key and name', async () => {
    const { app, posts } = await started();
    expect(app.hasStep).toBe(true);
    await app.open(app.fleet!.repos[0]!.key);
    expect(app.sheets).toEqual(['float', 'smoke']);
    await app.stepSheet('float');
    expect(posts).toEqual([{ path: '/api/testing/sheet-step/start', body: { key: app.fleet!.repos[0]!.key, sheet: 'float' } }]);
    expect(app.stepView).toBe(true);
    expect(app.step.session).toBe(7);
    expect(app.step.running).toBe(true);
    expect(app.step.doc?.title).toBe(':UI option float');
    expect(app.step.sheet).toBe('float');
    expect(app.stepFailure).toBeNull();
    app.stop();
  });

  it('runs a test case of the editor by its file, gives it the breakpoints first and stays in the editor', async () => {
    const { app, posts, stopOnRead } = await started();
    const key = app.fleet!.repos[0]!.key;
    await app.open(key);
    stopOnRead(true);
    expect(await app.stepCase('float.case.json', [2, 1], true)).toBe(true);
    expect(posts).toEqual([
      { path: '/api/testing/sheet-step/start', body: { key, case: 'float.case.json' } },
      { path: '/api/testing/sheet-step/command', body: { command: 'break', n: 1 } },
      { path: '/api/testing/sheet-step/command', body: { command: 'break', n: 2 } },
      // `continue` waits for the first stop of the run and is for that stop
      { path: '/api/testing/sheet-step/command', body: { command: 'continue', stop: 1 } },
    ]);
    expect(app.stepView).toBe(false);
    expect(app.step.sheet).toBe('float.case.json');
    expect(app.step.breaks).toEqual([1, 2]);
    // step by step: the run waits before its first step, nothing but the start goes out
    posts.length = 0;
    expect(await app.stepCase('float.case.json', [], false)).toBe(true);
    expect(posts.map((p) => p.path)).toEqual(['/api/testing/sheet-step/start']);
    // a refused start says why and sends nothing more
    posts.length = 0;
    expect(await app.stepCase('refused.case.json', [1], true)).toBe(false);
    expect(app.stepFailure).toBe('refused: refused on the workstation');
    expect(posts.map((p) => p.path)).toEqual(['/api/testing/sheet-step/start']);
    app.stop();
  });

  it('says which sheet starts until the hub answers the start, and nothing starts any more once it did', async () => {
    const { app, holdStart } = await started();
    await app.open(app.fleet!.repos[0]!.key);
    let answer = (): void => {};
    holdStart(new Promise<void>((resolve) => (answer = resolve)));
    const going = app.stepSheet('float');
    // the view is open before the hub answered: it says the sheet starts, not that there is no run
    expect(app.stepView).toBe(true);
    expect(app.stepStarting).toBe('float');
    expect(app.step.session).toBeNull();
    answer();
    await going;
    expect(app.stepStarting).toBeNull();
    expect(app.step.session).toBe(7);
    // a refused start ends the starting too, with the reason
    holdStart(null);
    await app.stepSheet('refused');
    expect(app.stepStarting).toBeNull();
    expect(app.stepFailure).toBe('refused: refused on the workstation');
    app.stop();
  });

  it('says why a start was refused, and the words of the hub are shown as text', async () => {
    const { app } = await started();
    await app.open(app.fleet!.repos[0]!.key);
    await app.stepSheet('refused');
    expect(app.stepFailure).toBe('refused: refused on the workstation');
    expect(app.step.session).toBeNull();
    app.stop();
  });

  it('takes the lines of the stream after the state it holds, and sends the commands the hub takes', async () => {
    const { app, posts } = await started();
    await app.open(app.fleet!.repos[0]!.key);
    await app.stepSheet('float');
    posts.length = 0;
    // A line the state already holds changes nothing; a later one does.
    await app.onMessage(line(7, 2, ev('size', { size: '80x24', state: 'open' })));
    expect(app.step.seq).toBe(2);
    // Before the run waits at a stop nothing that sends it on goes out.
    await app.stepNext();
    expect(posts).toEqual([]);
    await app.onMessage(line(7, 3, ev('paused', { size: '80x24', n: 1, reason: 'start' }), 1));
    expect(app.step.paused).toBe('start');
    expect(app.step.at).toBe(1);
    expect(app.step.stop).toBe(1);
    await app.stepNext();
    expect(posts.at(-1)?.body).toEqual({ command: 'next', stop: 1 });
    const asked = posts.length;
    // The hub says that the stop took its command, before any line of the step: nothing waits there any more.
    await app.onMessage(line(7, 4, { event: 'taken', stop: 1 }));
    expect(app.step.stop).toBeNull();
    await app.stepNext();
    expect(posts.length).toBe(asked);
    await app.onMessage(line(7, 5, ev('step-before', { size: '80x24', n: 1, total: 2, action: 'keys', value: ':UI<CR>' })));
    // While the step runs a key sends nothing: the command would wait in the pipe and run the next step unasked.
    await app.stepNext();
    await app.stepContinue();
    expect(posts.length).toBe(asked);
    await app.onMessage(line(7, 6, ev('step-after', { size: '80x24', n: 1, status: 'pass', ms: 3, image: true })));
    expect(app.step.stop).toBeNull();
    await app.onMessage(line(7, 7, ev('paused', { size: '80x24', n: 2, reason: 'step' }), 2));
    expect(app.step.stop).toBe(2);
    expect(app.step.marks['80x24']?.[1]?.image).toBe(true);
    app.stepChosen = 3;
    await app.stepUntil();
    await app.stepToggleBreak(2);
    expect(app.step.breaks).toEqual([2]);
    await app.stepToggleBreak(2);
    expect(app.step.breaks).toEqual([]);
    // The hub says that the stop took its command (from this window or another): nothing waits here any more, and
    // a key sends nothing.
    await app.onMessage(line(7, 8, { event: 'taken', stop: 2 }));
    expect(app.step.stop).toBeNull();
    await app.stepContinue();
    await app.stepNext();
    await app.stepAbort();
    expect(posts.map((p) => p.body)).toEqual([
      { command: 'next', stop: 1 },
      { command: 'until', n: 3, stop: 2 },
      { command: 'break', n: 2 },
      { command: 'clear', n: 2 },
      { command: 'abort' },
    ]);
    // The answer of the hub to a command is an older state than the stream brought: it is not taken.
    expect(app.step.seq).toBe(8);
    expect(app.step.marks['80x24']?.[1]).toBeDefined();
    app.stop();
  });

  it('answers a question with yes or no and a note; next is a no', async () => {
    const { app, posts } = await started();
    await app.open(app.fleet!.repos[0]!.key);
    await app.stepSheet('float');
    posts.length = 0;
    await app.onMessage(line(7, 3, ev('ask', { size: '80x24', n: 1, text: 'Does it sound right?' }), 1));
    expect(app.step.question?.text).toBe('Does it sound right?');
    await app.stepYes();
    await app.stepAnswer(false, '  the sound stutters ');
    await app.stepNext();
    expect(posts.map((p) => p.body)).toEqual([
      { command: 'answer', yes: true, stop: 1 },
      { command: 'answer', yes: false, text: 'the sound stutters', stop: 1 },
      { command: 'answer', yes: false, stop: 1 },
    ]);
    // Without a question, y does nothing.
    await app.onMessage(line(7, 4, ev('step-after', { size: '80x24', n: 1, status: 'pass', ms: 1 })));
    await app.stepYes();
    expect(posts.length).toBe(3);
    app.stop();
  });

  it('says that another window was faster when its command is for a stop the run has left, and shows the stop of now', async () => {
    const { app, posts, setState, staleOnce } = await started();
    await app.open(app.fleet!.repos[0]!.key);
    await app.stepSheet('float');
    posts.length = 0;
    await app.onMessage(line(7, 3, ev('ask', { size: '80x24', n: 1, text: 'Does it sound right?' }), 1));
    // Another window answered: the run went on to its next question, and this page has not heard of it yet.
    setState({
      schema: 1,
      kind: 'hub.sheet_step',
      available: true,
      session: 7,
      running: true,
      seq: 7,
      stop: 2,
      key: 'k',
      sheet: 'float',
      events: [START, ev('size', { size: '80x24', state: 'open' }), ev('step-after', { size: '80x24', n: 1, status: 'pass', ms: 1 }), ev('ask', { size: '80x24', n: 2, text: 'Is the level right?' })],
    });
    staleOnce();
    await app.stepYes();
    expect(posts.map((p) => p.body)).toEqual([{ command: 'answer', yes: true, stop: 1 }]);
    // No failure of the hub: the page says what happened and shows the question that waits now, unanswered.
    expect(app.stepStale).toBe(true);
    expect(app.stepFailure).toBeNull();
    expect(app.step.question?.text).toBe('Is the level right?');
    expect(app.step.stop).toBe(2);
    expect(app.step.marks['80x24']?.[1]?.status).toBe('pass');
    // The next command is for the stop of now, and the line is gone.
    await app.stepAnswer(false, '');
    expect(posts.at(-1)?.body).toEqual({ command: 'answer', yes: false, stop: 2 });
    expect(app.stepStale).toBe(false);
    app.stop();
  });

  it('sends nothing for a stop that took its command in another window, also as a page that comes later', async () => {
    const { app, posts, setState } = await started();
    // The events still name the stop; the hub says that no stop waits for a command.
    setState({
      schema: 1,
      kind: 'hub.sheet_step',
      available: true,
      session: 7,
      running: true,
      seq: 4,
      stop: null,
      key: 'k',
      sheet: 'float',
      events: [START, ev('size', { size: '80x24', state: 'open' }), ev('paused', { size: '80x24', n: 1, reason: 'start' })],
    });
    await app.readStep();
    expect(app.step.running).toBe(true);
    expect(app.step.stop).toBeNull();
    await app.stepNext();
    app.stepChosen = 2;
    await app.stepUntil();
    await app.stepContinue();
    expect(posts).toEqual([]);
    app.stop();
  });

  it('sends a note while the run goes on, one line, never empty or too long', async () => {
    const { app, posts } = await started();
    await app.open(app.fleet!.repos[0]!.key);
    await app.stepSheet('float');
    posts.length = 0;
    expect(await app.stepNote('  the border flickers ')).toBe(true);
    expect(await app.stepNote('   ')).toBe(false);
    expect(await app.stepNote('ä'.repeat(501))).toBe(false);
    expect(posts.map((p) => p.body)).toEqual([{ command: 'note', text: 'the border flickers' }]);
    app.stop();
  });

  it('reads the state whole when a line of another run comes, or the stream says resync', async () => {
    const { app, stateReads, setState } = await started();
    await app.open(app.fleet!.repos[0]!.key);
    await app.stepSheet('float');
    const before = stateReads();
    setState({ schema: 1, kind: 'hub.sheet_step', available: true, session: 8, running: true, seq: 1, key: 'k-0123456789ab', sheet: 'smoke', events: [START] });
    await app.onMessage(line(8, 1, START));
    expect(stateReads()).toBe(before + 1);
    expect(app.step.session).toBe(8);
    expect(app.step.sheet).toBe('smoke');
    await app.onMessage({ event: 'resync', data: '{}' });
    expect(stateReads()).toBe(before + 2);
    // A hello of a stream that came back reads it too.
    await app.onMessage({ event: 'hello', data: JSON.stringify({ rev: app.fleet?.rev }) });
    expect(stateReads()).toBe(before + 3);
    app.stop();
  });

  it('shows the run on request and reads its state when it holds none', async () => {
    const { app, stateReads } = await started();
    expect(app.stepView).toBe(false);
    app.showStep();
    await Promise.resolve();
    expect(app.stepView).toBe(true);
    expect(stateReads()).toBe(1);
    app.hideStep();
    expect(app.stepView).toBe(false);
    // Leaving for the overview leaves the run too.
    app.showStep();
    app.close();
    expect(app.stepView).toBe(false);
    app.stop();
  });

  it('asks the run for the request an AI would get, shows the answer of the stream and sends nothing else', async () => {
    const { app, posts, setState } = await started();
    await app.open(app.fleet!.repos[0]!.key);
    await app.stepSheet('float');
    const commands = () => posts.filter((p) => p.path === '/api/testing/sheet-step/command').map((p) => p.body);
    // The run does not wait yet (a step runs): it reads no question now, so none is sent.
    await app.onMessage(line(7, 3, ev('step-before', { size: '80x24', n: 1, total: 2, action: 'keys', value: ':UI<CR>' })));
    await app.stepExplainAsk(1, 'what');
    expect(commands()).toEqual([]);
    expect(app.stepExplainAsked).toBeNull();

    await app.onMessage(line(7, 4, ev('paused', { size: '80x24', n: 1, reason: 'start' }), 1));
    setState({ schema: 1, available: true, session: 7, running: true, seq: 4, stop: 1, key: 'k', sheet: 'float', events: [START, ev('size', { size: '80x24', state: 'open' }), ev('paused', { size: '80x24', n: 1, reason: 'start' })] });
    await app.stepExplainAsk(1, 'what');
    expect(commands()).toEqual([{ command: 'explain', n: 1, kind: 'what' }]);
    expect(app.stepExplainAsked).toEqual({ n: 1, kind: 'what' });
    expect(app.stepExplain).toBeNull();

    // testing.nvim built it: the page holds it, beside the state of the run, which a read of the hub replaces.
    const request = ev('explain', { size: '80x24', n: 1, kind: 'what', system: 'You explain one step.', prompt: 'Sheet ui.float\nQuestion: What does this step do?' });
    await app.onMessage(line(7, 5, request));
    expect(app.stepExplain).toMatchObject({ n: 1, kind: 'what', prompt: 'Sheet ui.float\nQuestion: What does this step do?' });
    expect(app.stepExplainAsked).toBeNull();
    await app.readStep();
    expect(app.stepExplain?.n).toBe(1);
    // Nothing but the one command of the list went out: no request to an AI, no other route.
    expect(posts.map((p) => p.path)).toEqual(['/api/testing/sheet-step/start', '/api/testing/sheet-step/command']);

    // A question the run refuses (the result of a step that did not run) is answered by its error.
    await app.stepExplainAsk(2, 'result');
    expect(app.stepExplain).toBeNull();
    expect(app.stepExplainAsked).toEqual({ n: 2, kind: 'result' });
    await app.onMessage(line(7, 6, ev('error', { message: 'step 2 has not run yet' })));
    expect(app.stepExplainAsked).toBeNull();
    expect(app.step.error).toBe('step 2 has not run yet');
    // The same question again is refused with the same words: that is an answer too, the page does not wait on.
    await app.stepExplainAsk(2, 'result');
    expect(app.stepExplainAsked).toEqual({ n: 2, kind: 'result' });
    await app.onMessage(line(7, 7, ev('error', { message: 'step 2 has not run yet' })));
    expect(app.stepExplainAsked).toBeNull();
    expect(app.step.error).toBe('step 2 has not run yet');

    // A request of another run is not this run's, and a new run forgets the one before.
    await app.onMessage(line(7, 8, request));
    await app.onMessage(line(8, 9, { ...request, prompt: 'of another run' }));
    expect(app.stepExplain?.prompt).not.toBe('of another run');
    await app.stepSheet('smoke');
    setState({ schema: 1, available: true, session: 9, running: true, seq: 1, key: 'k', sheet: 'smoke', events: [START] });
    await app.readStep();
    expect(app.stepExplain).toBeNull();
    app.stop();
  });
});
