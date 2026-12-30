import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import { App, TOKEN_KEY, type StorageLike } from './app.svelte';
import { guardFor } from './guard';
import { textsOf } from './i18n';
import { HubSource, queryValue } from './source';
import Release from '../views/Release.svelte';

// The release assistant on the page: its steps are requests to the hub with exactly the repository and the full
// commit id a person chose, the way to the release leads through the review aid and the question, and what the hub
// or the engine refuses is said and changes nothing.

const S1 = '1111111111111111111111111111111111111111';
const S2 = '2222222222222222222222222222222222222222';
const RED = 'fixture-owner/beta.nvim';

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

interface Options {
  /** The red repository is in solo mode. */
  solo?: boolean;
  /** The answer to `release/show`; a function sees the sha asked. */
  show?: (sha: string) => unknown;
  /** The answer to `POST release`, with its status, when the hub refuses to start it. */
  release?: { status: number; body: unknown };
  /** What `release/outcome` says once the release ended (after one `pending`); the default is a good release. */
  outcome?: Record<string, unknown>;
  /** The looks at `release/outcome` the hub does not answer (`500`), by their number from 1; `all`: none is answered. */
  outcomeFails?: number[] | 'all';
  /** Hold the answer to `release/commits` until this is resolved. */
  holdCommits?: Promise<void>;
  /** Hold the first answer to `release/repos` until this is resolved. */
  holdFirstRepos?: Promise<void>;
}

function hub(options: Options = {}) {
  const asked: string[] = [];
  const posts: { path: string; body: unknown }[] = [];
  let started: { repo: string; sha: string } | null = null;
  let outcomeReads = 0;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const show = (sha: string) => ({
    schema: 1,
    kind: 'hub.release.show',
    exit: 0,
    problem: null,
    repo: RED,
    sha,
    show: {
      sha,
      already: false,
      prev: S1,
      compared: true,
      status: 'ahead',
      total_commits: 1,
      commits: [{ sha, author: 'Alice', title: 'feat: the newest' }],
      files: [{ path: '.github/workflows/ci.yml', status: 'modified', flag: 'workflow' }],
      files_total: 1,
      truncated: false,
    },
  });
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === '/api/testing/events') return new Promise<Response>(() => {});
    if (path === '/api/testing/hello') return json({ instance: 'i', version: '0', engine: { ready: true, problem: null } });
    if (path === '/api/testing/fleet') return json(fleetJson);
    if (path === '/api/testing/about') return json({ app: 'testing-desktop', version: '0' });
    if (path === '/api/testing/sheet-step') return json({ schema: 1, available: true, session: null, running: false, seq: 0, events: [] });
    if (init?.method === 'POST') {
      posts.push({ path, body: JSON.parse(String(init.body)) });
      if (path === '/api/testing/release') {
        if (options.release) return json(options.release.body, options.release.status);
        started = JSON.parse(String(init.body)) as { repo: string; sha: string };
        return json({ schema: 1, kind: 'hub.release.started', ...started }, 202);
      }
      return json({ error: { code: 'nope', message: 'nope' } }, 404);
    }
    asked.push(path);
    if (path === '/api/testing/release/outcome') {
      if (started === null) return json({ schema: 1, kind: 'hub.release.outcome', state: 'none' });
      outcomeReads += 1;
      if (options.outcomeFails === 'all' || options.outcomeFails?.includes(outcomeReads)) return json({ error: { code: 'internal', message: 'the hub is busy' } }, 500);
      // It runs for a moment: the first look finds it pending.
      if (outcomeReads === 1) return json({ schema: 1, kind: 'hub.release.outcome', state: 'pending', ...started });
      return json({
        schema: 1,
        kind: 'hub.release.outcome',
        state: 'done',
        ...started,
        exit: 0,
        problem: null,
        release: { already: false, recorded: true, reruns: [{ id: 71, name: 'ci', was: 'failure', ok: true }] },
        ...options.outcome,
      });
    }
    if (path === '/api/testing/guard') {
      return json({
        schema: 1,
        kind: 'hub.guard',
        exit: 0,
        problem: null,
        list: 'read',
        repos: [{ name: RED, guard: options.solo ? 'solo' : 'auto', flipped: null }],
      });
    }
    if (path === '/api/testing/release/repos') {
      if (options.holdFirstRepos && asked.filter((p) => p === path).length === 1) await options.holdFirstRepos;
      return json({
        schema: 1,
        kind: 'hub.release.repos',
        exit: 0,
        problem: null,
        repos: [
          { name: RED, listed: false, mode: null, guard: options.solo ? 'solo' : null, flipped: null, reviewed: 0, ci: 'failure', red: true },
          { name: 'fixture-owner/alpha.nvim', listed: true, mode: 'auto', reviewed: 2, ci: 'success', red: false },
        ],
      });
    }
    if (path.startsWith('/api/testing/release/commits?repo=')) {
      if (options.holdCommits) await options.holdCommits;
      return json({
        schema: 1,
        kind: 'hub.release.commits',
        exit: 0,
        problem: null,
        commits: [
          { sha: S2, title: 'feat: the newest', author: 'Alice', date: '2026-11-07T10:00:00Z', released: false },
          { sha: S1, title: 'fix: the one before', author: 'Bob', date: '2026-11-06T10:00:00Z', released: true },
        ],
      });
    }
    if (path.startsWith('/api/testing/release/show?')) {
      const sha = new URL(path, 'http://x').searchParams.get('sha') ?? '';
      return json((options.show ?? show)(sha));
    }
    return json({ error: { code: 'nope', message: 'nope' } }, 404);
  }) as typeof fetch;
  return { fetchFn, asked, posts };
}

async function started(options: Options = {}) {
  const h = hub(options);
  const session = new Memory();
  session.setItem(TOKEN_KEY, 't');
  const app = new App({ hub: new HubSource(h.fetchFn), session, sleep: () => Promise.resolve() });
  await app.start(null);
  const releaseAsked = () => h.asked.filter((p) => p.includes('/release'));
  return { ...h, app, releaseAsked };
}

/** Wait until the assistant is not asking any more. */
async function settled(app: App): Promise<void> {
  for (let i = 0; i < 50 && (app.release.busy || app.release.repos === null); i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('the release assistant on the page', () => {
  it('walks repository, commit, review aid, question and release, and sends exactly what was chosen', async () => {
    const { app, posts, releaseAsked } = await started();
    app.showRelease();
    expect(app.releaseView).toBe(true);
    await settled(app);
    expect(app.release.stage).toBe('repo');
    expect(app.release.repos?.map((r) => r.name)).toEqual([RED, 'fixture-owner/alpha.nvim']);

    await app.releaseChooseRepo(RED);
    expect(app.release.stage).toBe('commit');
    expect(app.release.commits?.map((c) => c.released)).toEqual([false, true]);

    await app.releaseChooseCommit(S2);
    expect(app.release.stage).toBe('review');
    expect(app.release.review?.files[0]?.flag).toBe('workflow');

    // Not on to the question before the person says they looked.
    app.releaseToConfirm();
    expect(app.release.stage).toBe('review');
    await app.releaseDo();
    expect(posts).toEqual([]);
    app.releaseLooked(true);
    app.releaseToConfirm();
    expect(app.release.stage).toBe('confirm');
    // Before the click: every failed and cancelled run of the commit starts again, not only the refused ones.
    expect(render(Release, { props: { app, t: textsOf('en') } }).body).toContain(
      'start all its failed and cancelled runs again, not only the refused ones?',
    );
    expect(textsOf('de')('release.confirm.ask', { repo: RED })).toContain('alle seine fehlgeschlagenen und abgebrochenen Läufe');

    await app.releaseDo();
    expect(posts).toEqual([{ path: '/api/testing/release', body: { repo: RED, sha: S2 } }]);
    expect(app.release.stage).toBe('done');
    expect(app.release.done).toMatchObject({ recorded: true, reruns: [{ id: 71, ok: true }] });
    expect(app.release.doneProblem).toBeNull();
    // released, and its run started again: this commit of this repository waits no more on this page
    expect(app.released).toEqual({ [RED.toLowerCase()]: S2 });
    // the CI state of exactly this commit can be shown, under the name its repository has in the fleet
    expect(app.releasedCommit).toEqual({ repo: 'beta.nvim', sha: S2 });
    // The hub answers the start at once: the page asks what became of it until it is not pending any more.
    expect(releaseAsked()).toEqual([
      '/api/testing/release/repos',
      // the `/` of `owner/name` as it is: the hub refuses an escape in a query (`queryValue`)
      `/api/testing/release/commits?repo=${RED}`,
      `/api/testing/release/show?repo=${RED}&sha=${S2}`,
      '/api/testing/release/outcome',
      '/api/testing/release/outcome',
    ]);
    app.stop();
  });

  it('names a repository in solo mode and does not choose it: its pushes run without a release', async () => {
    const { app, asked } = await started({ solo: true });
    await vi.waitFor(() => expect(guardFor(app.guards, 'Fixture-Owner/Beta.nvim')?.mode).toBe('solo'));
    app.showRelease(RED);
    await settled(app);
    expect(app.release.repos?.[0]).toMatchObject({ name: RED, guard: 'solo' });
    expect(app.release.stage).toBe('repo');
    await app.releaseChooseRepo(RED);
    expect(app.release.stage).toBe('repo');
    expect(asked.filter((p) => p.includes('release/commits'))).toEqual([]);
    app.stop();
  });

  it('opens at the commits of the repository of a red run, when the assistant offers it, whatever its case', async () => {
    const { app } = await started();
    app.showRelease('Fixture-Owner/Beta.nvim');
    await settled(app);
    expect(app.release.stage).toBe('commit');
    expect(app.release.repo).toBe(RED);
    app.showRelease('someone/else');
    await settled(app);
    expect(app.release.stage).toBe('repo');
    expect(app.release.repo).toBeNull();
    app.stop();
  });

  it('opens at the review of a refused commit: only the place is filled in, the tick and the release stay open', async () => {
    const { app, posts, releaseAsked } = await started();
    app.showRelease(RED, S2);
    await settled(app);
    expect(app.release).toMatchObject({ stage: 'review', repo: RED, sha: S2, looked: false, moved: null, done: null });
    expect(app.release.review?.sha).toBe(S2);
    // read only: the repositories, the commits, the review aid of exactly this commit
    expect(releaseAsked().map((p) => p.replace(/^\/api\/testing\/release\//, '').replace(/\?.*$/, ''))).toEqual(['repos', 'commits', 'show']);
    expect(posts).toEqual([]);
    // without the tick there is no way on
    app.releaseToConfirm();
    expect(app.release.stage).toBe('review');
    app.stop();
  });

  it('a refused commit that is released by now, or gone from the branch, is said and none is chosen in its place', async () => {
    for (const sha of [S1, '3'.repeat(40)]) {
      const { app, posts, releaseAsked } = await started();
      app.showRelease(RED, sha);
      await settled(app);
      expect(app.release, sha).toMatchObject({ stage: 'commit', repo: RED, sha: null, review: null, moved: sha });
      expect(releaseAsked().some((p) => p.includes('release/show'))).toBe(false);
      expect(posts).toEqual([]);
      // choosing one by hand takes the note away
      await app.releaseChooseCommit(S2);
      expect(app.release).toMatchObject({ stage: 'review', sha: S2, moved: null, looked: false });
      app.stop();
    }
    // a repository the assistant does not offer: its first step, and it says so (nothing about a commit)
    const { app } = await started();
    app.showRelease('someone/else', S2);
    await settled(app);
    expect(app.release).toMatchObject({ stage: 'repo', repo: null, sha: null, moved: null, absent: 'someone/else' });
    // choosing one by hand takes the sentence away; opened without a commit there is none
    await app.releaseChooseRepo(RED);
    expect(app.release.absent).toBeNull();
    app.showRelease('someone/else');
    await settled(app);
    expect(app.release).toMatchObject({ stage: 'repo', absent: null });
    app.stop();
  });

  it('an opening that was overtaken says and chooses nothing when its answer comes late', async () => {
    // A: opened for a repository the assistant offers, with a commit that is gone; its first answer is held
    let letGo = (): void => {};
    const { app, releaseAsked } = await started({ holdFirstRepos: new Promise<void>((resolve) => (letGo = resolve)) });
    const GONE = '3'.repeat(40);
    app.showRelease(RED, GONE);
    // B: opened again meanwhile, by hand, and gone on to the commits of its repository
    app.showRelease(RED);
    // the hub does one step at a time: B takes the reading A began, and only B goes on from it
    expect(releaseAsked().filter((p) => p.endsWith('release/repos'))).toHaveLength(1);
    letGo();
    await settled(app);
    expect(app.release.commits?.length).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.release).toMatchObject({ stage: 'commit', repo: RED, sha: null, moved: null, absent: null });
    expect(releaseAsked().some((p) => p.includes('release/show'))).toBe(false);
    app.stop();

    // the same with B at its first step (opened from the menu, nothing chosen yet): A must not choose for it
    let free = (): void => {};
    const second = await started({ holdFirstRepos: new Promise<void>((resolve) => (free = resolve)) });
    second.app.showRelease(RED, S2);
    second.app.showRelease();
    expect(second.app.release).toMatchObject({ stage: 'repo', repo: null, busy: true });
    free();
    await settled(second.app);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.app.release).toMatchObject({ stage: 'repo', repo: null, sha: null, moved: null, absent: null });
    expect(second.releaseAsked().some((p) => p.includes('release/commits'))).toBe(false);
    // a reading that is over is not kept: the next opening asks the hub anew
    second.app.showRelease();
    await settled(second.app);
    expect(second.releaseAsked().filter((p) => p.endsWith('release/repos'))).toHaveLength(2);
    second.app.stop();
  });

  it('takes no repository the assistant did not offer and no commit id that is not the full one', async () => {
    const { app, releaseAsked } = await started();
    app.showRelease();
    await settled(app);
    await app.releaseChooseRepo('someone/else');
    expect(app.release.stage).toBe('repo');
    await app.releaseChooseRepo(RED);
    for (const sha of ['2222222', 'main', '', S2.toUpperCase().replace(/2/g, 'A')]) await app.releaseChooseCommit(sha);
    expect(app.release.stage).toBe('commit');
    expect(releaseAsked().filter((p) => p.includes('/show'))).toEqual([]);
    app.stop();
  });

  it('an aid for another commit than the one chosen is no aid, and what the engine says is shown', async () => {
    const other = '9'.repeat(40);
    const moved = await started({ show: () => ({ exit: 0, problem: null, show: { sha: other, already: false, prev: S1, compared: true, commits: [], files: [], files_total: 0, truncated: false } }) });
    moved.app.showRelease(RED);
    await settled(moved.app);
    await moved.app.releaseChooseCommit(S2);
    expect(moved.app.release.review).toBeNull();
    expect(moved.app.release.failure).toContain('no review aid');
    moved.app.releaseLooked(true);
    moved.app.releaseToConfirm();
    expect(moved.app.release.stage).toBe('review');
    moved.app.stop();

    const gone = await started({ show: () => ({ exit: 3, problem: 'o/r has no commit: HTTP 404', show: null }) });
    gone.app.showRelease(RED);
    await settled(gone.app);
    await gone.app.releaseChooseCommit(S2);
    expect(gone.app.release.failure).toBe('o/r has no commit: HTTP 404');
    gone.app.stop();
  });

  it('a release the hub refuses leaves the question open and says why', async () => {
    const { app, posts } = await started({ release: { status: 409, body: { error: { code: 'not_shown', message: 'the review aid of this commit was not read just now' } } } });
    app.showRelease(RED);
    await settled(app);
    await app.releaseChooseCommit(S2);
    app.releaseLooked(true);
    app.releaseToConfirm();
    await app.releaseDo();
    expect(posts).toHaveLength(1);
    expect(app.release.stage).toBe('confirm');
    expect(app.release.failure).toBe('not_shown: the review aid of this commit was not read just now');
    expect(app.release.done).toBeNull();
    app.stop();
  });

  it('a release that is recorded while a re-run failed says both', async () => {
    const { app } = await started({
      outcome: { exit: 3, problem: 're-run 71 failed: HTTP 403', release: { already: false, recorded: true, reruns: [{ id: 71, name: 'ci', was: 'failure', ok: false, problem: 'HTTP 403' }] } },
    });
    app.showRelease(RED);
    await settled(app);
    await app.releaseChooseCommit(S2);
    app.releaseLooked(true);
    app.releaseToConfirm();
    await app.releaseDo();
    expect(app.release.stage).toBe('done');
    expect(app.release.done?.recorded).toBe(true);
    expect(app.release.doneProblem).toBe('re-run 71 failed: HTTP 403');
    // the refused run did not start again: the commit is not said to run
    expect(app.released).toEqual({});
    app.stop();
  });

  it('a release with no run to start again leaves the commit waiting: the refused run is still the newest', async () => {
    const { app } = await started({ outcome: { exit: 0, problem: null, release: { already: true, recorded: false, reruns: [] } } });
    app.showRelease(RED);
    await settled(app);
    await app.releaseChooseCommit(S2);
    app.releaseLooked(true);
    app.releaseToConfirm();
    await app.releaseDo();
    expect(app.release.stage).toBe('done');
    expect(app.release.done).toMatchObject({ already: true, reruns: [] });
    expect(app.released).toEqual({});
    app.stop();
  });

  it('a release that gave no document, or whose outcome is another release, is not shown as released', async () => {
    const walk = async (options: Options) => {
      const s = await started(options);
      s.app.showRelease(RED);
      await settled(s.app);
      await s.app.releaseChooseCommit(S2);
      s.app.releaseLooked(true);
      s.app.releaseToConfirm();
      await s.app.releaseDo();
      return s.app;
    };
    const failed = await walk({ outcome: { state: 'failed', release: undefined, error: { code: 'engine_timeout', message: 'the engine took too long' } } });
    expect([failed.release.stage, failed.release.done]).toEqual(['done', null]);
    expect(failed.release.doneProblem).toBe('engine_timeout: the engine took too long');
    failed.stop();

    expect(failed.release.doneUnknown).toBe(false);

    // Another tab released another commit meanwhile: its outcome is not this page's result.
    const other = await walk({ outcome: { sha: S1 } });
    expect([other.release.stage, other.release.done, other.release.doneUnknown]).toEqual(['done', null, true]);
    other.stop();
  });

  it('a look at the outcome that fails does not lose a release that went through', async () => {
    const walk = async (options: Options) => {
      const s = await started(options);
      s.app.showRelease(RED);
      await settled(s.app);
      await s.app.releaseChooseCommit(S2);
      s.app.releaseLooked(true);
      s.app.releaseToConfirm();
      await s.app.releaseDo();
      return s;
    };
    // Some looks fail (the hub was busy for a moment): the page looks again and shows what became of the release.
    const shaky = await walk({ outcomeFails: [1, 2, 4] });
    expect(shaky.app.release.stage).toBe('done');
    expect(shaky.app.release.done).toMatchObject({ recorded: true });
    expect([shaky.app.release.doneUnknown, shaky.app.release.failure]).toEqual([false, null]);
    expect(shaky.posts).toHaveLength(1);
    shaky.app.stop();

    // No look is answered: the release was started, and the page says that it does not know how it ended. It does
    // not go back to the question, where a second click would look like a way to try again.
    const dark = await walk({ outcomeFails: 'all' });
    expect([dark.app.release.stage, dark.app.release.done, dark.app.release.doneUnknown]).toEqual(['done', null, true]);
    expect(dark.app.release.doneProblem).toContain('internal');
    expect(dark.posts).toHaveLength(1);
    dark.app.stop();
  });

  it('goes back one step at a time and forgets what the step left behind chose', async () => {
    const { app } = await started();
    app.showRelease(RED);
    await settled(app);
    await app.releaseChooseCommit(S2);
    app.releaseLooked(true);
    app.releaseToConfirm();
    app.releaseBack();
    expect([app.release.stage, app.release.looked]).toEqual(['review', true]);
    app.releaseBack();
    expect([app.release.stage, app.release.sha, app.release.review, app.release.looked]).toEqual(['commit', null, null, false]);
    app.releaseBack();
    expect([app.release.stage, app.release.repo, app.release.commits]).toEqual(['repo', null, null]);
    app.stop();
  });

  it('does not take a second step while one is on its way, and drops an answer the person left behind', async () => {
    let let_go: () => void = () => {};
    const { app, releaseAsked } = await started({ holdCommits: new Promise<void>((resolve) => (let_go = resolve)) });
    app.showRelease();
    await settled(app);
    const reading = app.releaseChooseRepo(RED);
    expect(app.release.busy).toBe(true);
    // A click while the commits are read does nothing.
    await app.releaseChooseCommit(S2);
    app.releaseBack();
    expect(app.release.stage).toBe('commit');
    expect(releaseAsked().filter((p) => p.includes('/show'))).toEqual([]);
    // The person opens the assistant anew: the answer of the old step is not taken.
    app.showRelease();
    let_go();
    await reading;
    await settled(app);
    expect(app.release.stage).toBe('repo');
    expect(app.release.commits).toBeNull();
    app.stop();
  });

  it('leaves the stepped run and the assistant to one view at a time', async () => {
    const { app } = await started();
    app.showRelease();
    expect([app.releaseView, app.stepView]).toEqual([true, false]);
    app.showStep();
    expect([app.releaseView, app.stepView]).toEqual([false, true]);
    app.showRelease();
    app.hideRelease();
    expect(app.releaseView).toBe(false);
    app.stop();
  });
});

describe('a value of a query to the hub', () => {
  it('keeps the slash of owner/name, which the kit takes as it is, and escapes the rest, which it refuses', () => {
    expect(queryValue('fixture-owner/alpha.nvim')).toBe('fixture-owner/alpha.nvim');
    expect(queryValue(S2)).toBe(S2);
    expect(queryValue('a b&c=d')).toBe('a%20b%26c%3Dd');
  });
});
