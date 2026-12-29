// Where the page gets its documents from. The views know nothing of the transport: the hub answers over HTTP here,
// a folder of an export answers in the web variant (testing-web), both through `TestingSource`. Only the documents
// of `testing-export/1` cross it, as the engine wrote them.

import type { Fleet, FindingsDoc, RepoDoc } from './contract';
import { ApiError, etagOf, failure, HubClient, textOf } from 'appkit-ui/client';

export { ApiError };

/** What a source can do besides reading; the views leave out what it cannot. */
export interface Capabilities {
  /** It can pair and say whether its engine is ready (the hub); a folder has neither. */
  session: boolean;
  /** It says which engine answers (`about`). */
  about: boolean;
  /** It has the findings of a run; an export folder holds none. */
  findings: boolean;
  /**
   * It can start something on the PC: a test sheet step by step, a run of a suite or of spec files through the engine
   * (the hub, with an engine); a folder and a phone cannot.
   */
  step: boolean;
  /** It can read the machines of the pool (`machines` of the hub, also for a phone); a folder cannot. */
  machines: boolean;
}

/** A read of the fleet: a new document, or the one the page holds is still the current one. */
export type FleetResult = { kind: 'fresh'; doc: Fleet; etag: string | null } | { kind: 'not_modified' };

/** The build and the engine that answers, and where the hub reads from (as words, never a path). */
export interface About {
  app: string;
  version: string;
  engine: { version: string | null; git: string | null; nvim: string | null } | null;
  engineProblem: string | null;
  /** `tasksVault`: where the vault of the tasks was named (`environment`, `setting`), `null`: none is. */
  reads: { stateDir: string | null; areas: string | null; tasksVault: string | null };
  /** Whether the hub asks GitHub, and why not: `file`, `gh`, `no_token`, `engine_too_old`, `no_engine`, `off`. */
  ci: string | null;
}

export interface TestingSource {
  readonly capabilities: Capabilities;
  /** The fleet; with the tag of the one held, `not_modified` when it is still the current one. */
  fleet(etag: string | null): Promise<FleetResult>;
  /** One repository with its red cases, by its key of the fleet. */
  repo(key: string, signal?: AbortSignal): Promise<RepoDoc>;
  /** The findings of the last run of a repository; only with the capability `findings`. */
  finding?(key: string, signal?: AbortSignal): Promise<FindingsDoc>;
  /** The names of the test sheets of a repository (its `TESTS/sheets`); only with the capability `step`. */
  sheets?(key: string, signal?: AbortSignal): Promise<string[]>;
  /**
   * The machines of the pool as the hub answers (`lib/machines.ts` folds it), with what ran on them in the last `days`;
   * `refresh` asks the machines themselves (it wakes none). Only with the capability `machines`.
   */
  machines?(ask: MachinesAsked, signal?: AbortSignal): Promise<unknown>;
  /** A page of the single runs of a machine or of a repository; only with the capability `machines`. */
  machineRuns?(ask: RunsAsked, signal?: AbortSignal): Promise<unknown>;
}

export interface MachinesAsked {
  days: number;
  refresh?: boolean;
}

/** `machine` or `repo` is there, or both. */
export interface RunsAsked {
  machine?: string;
  repo?: string;
  day?: string;
  cursor?: string;
}

/**
 * A command to a stepped run, as the hub takes it (`sheetstep::Command`): a closed list, the hub builds the line.
 * `next`, `continue`, `until` and `answer` send the run on from where it waits: on the wire they name the stop they
 * are for (`StepCommandSent`), and the hub passes on one of them per stop.
 */
export type StepCommand =
  | { command: 'next' | 'continue' | 'abort' }
  | { command: 'until' | 'break' | 'clear'; n: number }
  | { command: 'answer'; yes: boolean; text?: string }
  | { command: 'note'; text: string }
  | { command: 'explain'; n: number; kind: 'what' | 'watch' | 'result' };

/** A command as it goes to the hub: one that sends the run on carries the stop the page showed. */
export type StepCommandSent = StepCommand & { stop?: number };

/**
 * A value of a query as the hub takes it: the kit refuses an escape (`parse_query` of appkit-hub: letters, digits, `.`,
 * `_`, `-` and `/` only), so the `/` of `owner/name` goes as it is; anything else is escaped and refused there, never
 * sent as something it is not.
 */
export function queryValue(value: string): string {
  return encodeURIComponent(value).replaceAll('%2F', '/');
}

/** Where the routes of this app live (`IDENTITY.route` of testing-hub). */
export const API = '/api/testing';

/** The hub of testing-desktop: the transport (token, refusal, pairing, hello) is the kit's. */
export class HubSource extends HubClient<Fleet> implements TestingSource {
  readonly capabilities: Capabilities = { session: true, about: true, findings: true, step: true, machines: true };

  constructor(fetchFn: typeof fetch, base: string = '') {
    super(fetchFn, API, base);
  }

  /** The `fetch` the event stream is read with (the kit's `StreamSession`). */
  get fetcher(): typeof fetch {
    return this.fetchFn;
  }

  async fleet(etag: string | null): Promise<FleetResult> {
    const headers: Record<string, string> = {};
    if (etag) headers['If-None-Match'] = `"${etag}"`;
    const response = await this.request(this.route('fleet'), { headers });
    if (response.status === 304) return { kind: 'not_modified' };
    if (!response.ok) throw await failure(response);
    return { kind: 'fresh', doc: (await response.json()) as Fleet, etag: etagOf(response.headers.get('etag')) };
  }

  repo(key: string, signal?: AbortSignal): Promise<RepoDoc> {
    const path = `${this.route('repo')}?key=${encodeURIComponent(key)}`;
    return this.json<RepoDoc>(path, signal ? { signal } : undefined);
  }

  /** The findings of the last run of one repository (the hub only; an export folder holds none). */
  finding(key: string, signal?: AbortSignal): Promise<FindingsDoc> {
    const path = `${this.route('finding')}?key=${encodeURIComponent(key)}`;
    return this.json<FindingsDoc>(path, signal ? { signal } : undefined);
  }

  /** The names of the sheets of one repository, nothing of their content. */
  async sheets(key: string, signal?: AbortSignal): Promise<string[]> {
    const path = `${this.route('sheet-step/sheets')}?key=${encodeURIComponent(key)}`;
    const doc = await this.json<Record<string, unknown>>(path, signal ? { signal } : undefined);
    return Array.isArray(doc['sheets']) ? doc['sheets'].filter((s): s is string => typeof s === 'string') : [];
  }

  /** The machines of the pool: the hub asks the engine, within a time limit, and answers with a word when it cannot. */
  machines(ask: MachinesAsked, signal?: AbortSignal): Promise<unknown> {
    return this.json<unknown>(`${this.route('machines')}?days=${ask.days}${ask.refresh ? '&refresh=1' : ''}`, signal ? { signal } : undefined);
  }

  machineRuns(ask: RunsAsked, signal?: AbortSignal): Promise<unknown> {
    const parts = (['machine', 'repo', 'day', 'cursor'] as const).flatMap((k) => (ask[k] === undefined ? [] : [`${k}=${encodeURIComponent(ask[k])}`]));
    return this.json<unknown>(`${this.route('machines/runs')}?${parts.join('&')}`, signal ? { signal } : undefined);
  }

  /** The CI state of one commit of a repository of the fleet: read from GitHub by the engine. */
  commitCi(key: string, sha: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('ci/commit')}?key=${encodeURIComponent(key)}&sha=${sha}`);
  }

  /** How often the functions of a repository ran that no spec names, per machine. */
  usage(key: string, signal: AbortSignal): Promise<unknown> {
    return this.json<unknown>(`${this.route('usage')}?key=${encodeURIComponent(key)}`, { signal });
  }

  /** The functions and classes of a repository; `reading` when the engine is not through yet: ask again. */
  targets(key: string, signal: AbortSignal): Promise<unknown> {
    return this.json<unknown>(`${this.route('targets')}?key=${encodeURIComponent(key)}`, { signal });
  }

  /** The finding of one of them; a POST since the id of a function holds signs a query of the hub does not take. */
  usageFinding(key: string, id: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('usage/finding'), { key, id });
  }

  /** Where the stepped run of the hub stands: its state document (`lib/step.ts` folds it). */
  stepState(): Promise<unknown> {
    return this.json<unknown>(this.route('sheet-step'));
  }

  /** Start a stepped run of a sheet of a repository; the state of the run comes back. */
  stepStart(key: string, sheet: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('sheet-step/start'), { key, sheet });
  }

  /**
   * Start a stepped run of a test case of the editor (`TESTS/cases/<file>`): the hub gives the engine the path of the
   * file, so a sheet of the same name never runs in its place. The state of the run comes back; it names the file.
   */
  stepStartCase(key: string, file: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('sheet-step/start'), { key, case: file });
  }

  /** One command of the list to the run. */
  stepCommand(command: StepCommandSent): Promise<unknown> {
    return this.postJson<unknown>(this.route('sheet-step/command'), command);
  }

  /** Where the request about a step would go (`lib/explain.ts` folds it); the hub asks without sending. */
  explainTarget(): Promise<unknown> {
    return this.json<unknown>(this.route('sheet-step/explain-target'));
  }

  /**
   * Send the request about step `n` that the line `seq` of the run `session` brought. The page names it and sends
   * no text: the hub sends what it holds, or refuses (`stale`) when that is another request.
   */
  explainSend(session: number, seq: number, n: number, kind: 'what' | 'watch' | 'result'): Promise<unknown> {
    return this.postJson<unknown>(this.route('sheet-step/explain-send'), { session, seq, n, kind });
  }

  /** End the request to the AI that is under way, when it is this one. */
  explainCancel(session: number, seq: number): Promise<unknown> {
    return this.postJson<unknown>(this.route('sheet-step/explain-cancel'), { session, seq });
  }

  /** tasks-desktop on this machine, and the tasks that name the findings of a repository (`lib/handover.ts`). */
  handover(key: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('handover')}?key=${encodeURIComponent(key)}`);
  }

  /** Ask the hub to open tasks-desktop: at "Paste an intent", or at the task `task`. */
  handoverOpen(what: { task?: string; rule?: string } = {}): Promise<unknown> {
    return this.postJson<unknown>(this.route('handover/open'), what);
  }

  /** Where the run through the engine stands (`lib/run.ts` folds it). */
  runState(): Promise<unknown> {
    return this.json<unknown>(this.route('run'));
  }

  /** Start the suite of a repository, or its spec files whose name holds `file`, through the engine. */
  runStart(key: string, file?: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('run/start'), file === undefined ? { key } : { key, file });
  }

  /** Run the test cases of an execution list of `TESTS/cases` (`<id>.list.json`), in its order, through the engine. */
  runList(key: string, list: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('run/list'), { key, list });
  }

  /** Abort the run under way: it ends as stopped, with every process it started. */
  runAbort(): Promise<unknown> {
    return this.postJson<unknown>(this.route('run/abort'), {});
  }

  /** The guard mode of the repositories, as the engine reads it (`lib/guard.ts`). */
  guard(): Promise<unknown> {
    return this.json<unknown>(this.route('guard'));
  }

  /** The release assistant: the repositories a commit can be released of (`lib/release.ts` folds the answers). */
  releaseRepos(): Promise<unknown> {
    return this.json<unknown>(this.route('release/repos'));
  }

  /** The last commits of the default branch of a repository, each with whether it is released. */
  releaseCommits(repo: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('release/commits')}?repo=${queryValue(repo)}`);
  }

  /** The review aid of one commit: reading it is what allows its release, for a while. */
  releaseShow(repo: string, sha: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('release/show')}?repo=${queryValue(repo)}&sha=${queryValue(sha)}`);
  }

  /**
   * Start the release of that commit for the self-hosted runner and the re-run of its failed runs (the engine's
   * `testing ci release`). The hub answers at once; `releaseOutcome` says what became of it.
   */
  releaseCommit(repo: string, sha: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('release'), { repo, sha });
  }

  /** Where the release that was started last stands, and what it did. */
  releaseOutcome(): Promise<unknown> {
    return this.json<unknown>(this.route('release/outcome'));
  }

  /** The files of the test cases of a repository (`TESTS/cases`), each with what it is and how many problems it has. */
  cases(key: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('cases')}?key=${encodeURIComponent(key)}`);
  }

  /** The files of the test cases that differ from the last commit, as the engine says (it may take a while). */
  casesChanged(key: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('cases/changed')}?key=${encodeURIComponent(key)}`);
  }

  /** One file of the test cases: its document, its problems and the digest a write names. */
  caseFile(key: string, file: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('cases/file')}?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}`);
  }

  /** Write a document as a file of the test cases; `digest` is the one read (`null`: a new file). */
  caseWrite(key: string, file: string, digest: string | null, doc: unknown): Promise<unknown> {
    return this.postJson<unknown>(this.route('cases/file'), { key, file, digest, doc });
  }

  /** The problems a document would have as that file; nothing is written. */
  caseCheck(key: string, file: string, doc: unknown): Promise<unknown> {
    return this.postJson<unknown>(this.route('cases/check'), { key, file, doc });
  }

  /** The actions a case of `engine` takes, with their fields as that engine takes them. */
  caseCatalog(engine: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('cases/catalog')}?engine=${encodeURIComponent(engine)}`);
  }

  /** A file of the test cases under a new id, with the files that name it. */
  caseRename(key: string, file: string, digest: string, to: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('cases/rename'), { key, file, digest, to });
  }

  /** Write a test case, as it was read, as the hand-written sheet of its id (`TESTS/sheets/<id>.sheet.lua`). */
  caseSheet(key: string, file: string, digest: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('cases/lua'), { key, file, digest });
  }

  /** Take a file of the test cases away. */
  caseDelete(key: string, file: string, digest: string): Promise<unknown> {
    return this.postJson<unknown>(this.route('cases/delete'), { key, file, digest });
  }

  /**
   * The accessibility tree of a page or a window as the engine scans it (`testing-scan/1`): an app of `.testing.lua`, an
   * address; `engine` the engine that reads it (`browser`, or `desktop` / `webview` for the window of an app).
   */
  caseScan(key: string, app: string | null, open: string | null, engine: string | null): Promise<unknown> {
    return this.postJson<unknown>(this.route('cases/scan'), { key, ...(app ? { app } : {}), ...(open ? { open } : {}), ...(engine ? { engine } : {}) });
  }

  /** The windows of the running programs on this PC (`testing-windows/1`), for a scan of one of them. */
  caseWindows(key: string): Promise<unknown> {
    return this.json<unknown>(`${this.route('cases/windows')}?key=${encodeURIComponent(key)}`);
  }

  /** Scan one of them as it is; with `pick` the person points at an element of it, which the scan names (`picked`). */
  caseScanWindow(key: string, window: string, pick: boolean): Promise<unknown> {
    return this.postJson<unknown>(this.route('cases/scan'), { key, window, pick });
  }

  /** The picture of a step of the run (`image`: the target after the step, `shot`: the file of a `shot` step). */
  async stepImage(size: string, n: number, kind: 'image' | 'shot', signal?: AbortSignal): Promise<Blob> {
    const path = `${this.route('sheet-step/image')}?size=${encodeURIComponent(size)}&n=${n}&kind=${kind}`;
    const response = await this.request(path, signal ? { signal } : {});
    if (!response.ok) throw await failure(response);
    return response.blob();
  }

  /**
   * Whether the hub starts with the login: the one state that hub-desktop shows and switches too. `null` where there is
   * nothing to switch (the system cannot tell, or the hub has no login entry).
   */
  async autostart(): Promise<boolean | null> {
    try {
      const doc = await this.json<{ on: unknown }>(this.route('autostart'));
      return typeof doc.on === 'boolean' ? doc.on : null;
    } catch {
      return null;
    }
  }

  /** Switch the start with the login; what is true afterwards. */
  async setAutostart(on: boolean): Promise<boolean | null> {
    const doc = await this.postJson<{ on: unknown }>(this.route('autostart'), { on });
    return typeof doc.on === 'boolean' ? doc.on : null;
  }

  /** What this build is and which engine answers: only the words the page shows are taken. */
  async about(): Promise<About> {
    const doc = await this.json<Record<string, unknown>>(this.route('about'));
    const engine = doc['engine'];
    const reads = doc['reads'];
    const field = (obj: unknown, key: string): string | null =>
      typeof obj === 'object' && obj !== null && !Array.isArray(obj) ? textOf((obj as Record<string, unknown>)[key]) : null;
    return {
      app: textOf(doc['app']) ?? 'testing-desktop',
      version: textOf(doc['version']) ?? '',
      engine:
        typeof engine === 'object' && engine !== null && !Array.isArray(engine)
          ? { version: field(engine, 'version'), git: field(engine, 'git'), nvim: field(engine, 'nvim') }
          : null,
      engineProblem: textOf(doc['engine_problem']),
      reads: { stateDir: field(reads, 'state_dir'), areas: field(reads, 'areas'), tasksVault: field(reads, 'tasks_vault') },
      ci: textOf(doc['ci']),
    };
  }
}
