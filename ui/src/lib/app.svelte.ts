// The page on the hub: the session with it and its event stream. What it reads is `Reader`'s. Everything the page reaches
// outside (the hub, the storage of the tab, the clock) comes in through `Env`, so the unit tests run it without a browser.
// What is new comes by the event stream of the hub: nothing asks on a timer.

import { StreamSession } from 'appkit-ui/session';
import { signOut } from 'appkit-ui/signout';
import type { SseMessage } from 'appkit-ui/sse';
import { messageOf, Reader } from './reader.svelte';
import { ApiError, type About, type HubSource, type StepCommand, type StepCommandSent } from './source';
import { handoverOf, isRuleId, isTaskId, type Handover, type Opened } from './handover';
import { guardsFrom } from './guard';
import { commitsFrom, emptyWizard, isFullSha, outcomeFrom, reposFrom, reviewFrom, type Wizard } from './release';
import { fileTextProblem, runFrom, type RunView } from './run';
import type { CommitName, RunLink } from './runlink';
import type { Editor } from './editor.svelte';
import { answerOf, targetOf, type ExplainAnswer, type ExplainTarget } from './explain';
import { emptyStep, explainOf, fromDocument, fromStream, isStale, noteProblem, STREAM_EVENT, type ExplainKind, type ExplainRequest, type StepState } from './step';

export type { Phase } from './reader.svelte';

/** Where the session token of the tab is kept: the tab only (`sessionStorage`), never longer. */
export const TOKEN_KEY = 'testing-desktop.session';

/** How long the page waits before it asks a hub that did not answer, or an engine that was not ready, again. */
export const RETRY_MS = 3000;

/** How often the page asks where a run through the engine stands while it runs (the hub streams no run). */
export const RUN_POLL_MS = 2000;

/** How often the page asks what became of a release while it runs (the hub answers its start at once). */
export const RELEASE_POLL_MS = 1000;

/** How many looks in a row may fail before the page says that it does not know what became of a release. */
export const RELEASE_POLL_MISSES = 5;

/** How often a pairing code is tried again when the hub says that there were too many attempts. */
export const EXCHANGE_RETRIES = 3;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Env {
  hub: HubSource;
  session: StorageLike;
  sleep: (ms: number) => Promise<void>;
  /**
   * Resolves at once while the page is in front, and when it comes back while it is in the background (a hidden tab
   * asks nobody for anything). Without it the page counts as always in front.
   */
  whenVisible?: () => Promise<void>;
}

/** A storage that throws (a browser that forbids it) is a storage that holds nothing. */
function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export class App extends Reader {
  override onHub(): App {
    return this;
  }

  /** Why the engine is not ready, as the hub says it (a short code). */
  problem = $state<string | null>(null);
  /** The pairing code of the address was refused (used or too old). */
  pairRefused = $state(false);
  /** The hub took no more pairing attempts for now; the code was not looked at. */
  pairLimited = $state(false);

  /** The stepped run of a sheet, as the hub holds it (`lib/step.ts`); the stream keeps it current. */
  step = $state<StepState>(emptyStep());
  /** Why the last start or command of the run was refused; `null` once one went through. */
  stepFailure = $state<string | null>(null);
  /**
   * The sheet whose start the hub is still working on (it answers with the first event of the run: a browser sheet
   * starts Neovim, node and Chrome first); `null` when no start is under way.
   */
  stepStarting = $state<string | null>(null);
  /**
   * The last command was for a stop the run had left already: another window (or a second click) gave the command
   * first. The page read where the run stands now; the view says so until the next command.
   */
  stepStale = $state(false);
  /** The step whose tile is shown, chosen in the list; `null`: the last one that did something. */
  stepChosen = $state<number | null>(null);
  /**
   * The request an AI would get about a step, as testing.nvim built it when the person asked (`stepExplainAsk`). The
   * page shows it; it is sent only when the person says so (`stepExplainSend`), and then by the hub, which sends the
   * request it holds and never a text of this page.
   */
  stepExplain = $state<ExplainRequest | null>(null);
  /** Where the shown request would go, as the hub says it; asked when a request is shown. */
  stepTarget = $state<ExplainTarget>({ state: 'unknown' });
  /** A request is with the AI and its answer has not come. */
  stepSending = $state(false);
  /** The answer to the shown request. */
  stepSent = $state<ExplainAnswer | null>(null);
  /** Why the last send brought no answer. */
  stepSendProblem = $state<string | null>(null);
  /** Counts the sends and the questions for the target: an answer to an older one is dropped. */
  private sendSeq = 0;
  private targetSeq = 0;
  /** The request that is with the AI, as the hub was named it: what a cancel names. */
  private sendingFor: { session: number; seq: number } | null = null;
  /** The question that is on its way to the run and not answered yet. */
  stepExplainAsked = $state<{ n: number; kind: ExplainKind } | null>(null);

  /** The run through the engine that is or was last (`lib/run.ts`); `null` before the first. */
  run = $state<RunView | null>(null);
  /** Why the last start of a run was refused; `null` once one went through. */
  runFailure = $state<string | null>(null);
  /** What the hub knows for a finding handed to tasks-desktop, of the open repository; `null` until read. */
  handover = $state<Handover | null>(null);
  private following = false;

  /**
   * A run a link asks for (`lib/runlink.ts`), waiting for the person to confirm or drop it. It is offered only for a
   * repository of the fleet (`runOfferName`); a link alone never starts anything.
   */
  runOffer = $state<RunLink | null>(null);

  /** The commits a link names (`readCommitsLink`), shown with their CI state until the box is closed. */
  commits = $state<CommitName[] | null>(null);

  /** The release assistant for the runner guard (`lib/release.ts`): where a person stands in its steps. */
  release = $state<Wizard>(emptyWizard());
  // The step asked last: an answer to an earlier one (the person went on or back meanwhile) is dropped.
  private releaseAsked = 0;
  /** The opening of the assistant that counts: an earlier one whose answers come late does nothing more. */
  private releaseOpened = 0;
  /** The reading of the repositories of the assistant that is under way (`releaseRepos`). */
  private releaseReading: Promise<unknown> | null = null;

  /** The editor of the test cases of the open repository (`lib/editor.svelte.ts`); `null` while it is not shown. */
  editor = $state<Editor | null>(null);

  /** The event stream of the hub (the kit's `StreamSession`). */
  readonly stream = new StreamSession();

  private readonly env: Env;

  constructor(env: Env) {
    super(env.hub);
    this.env = env;
  }

  protected override get live(): boolean {
    return !this.stopped && this.env.hub.hasToken;
  }

  /** Bring the page up. `code` is a pairing code taken from the address. */
  async start(code: string | null): Promise<void> {
    this.stopped = false;
    this.stream.resume();
    this.phase = 'starting';
    this.paletteOpen = false;
    this.pairRefused = false;
    this.pairLimited = false;
    let token = safe(() => this.env.session.getItem(TOKEN_KEY));
    if (code) {
      for (let attempt = 0; ; attempt++) {
        try {
          const traded = await this.env.hub.exchange(code);
          token = traded;
          safe(() => this.env.session.setItem(TOKEN_KEY, traded));
          break;
        } catch (error) {
          // A code that is spent or too old: a session the tab has is still good.
          if (error instanceof ApiError && error.status === 401) {
            this.pairRefused = token === null;
            break;
          }
          // Too many attempts: the hub did not look at the code, which is still good but no longer in the address.
          const limited = error instanceof ApiError && error.status === 429;
          if (limited && attempt < EXCHANGE_RETRIES) {
            await this.tick(RETRY_MS);
            if (this.stopped) return;
            continue;
          }
          if (token !== null) break;
          if (limited) {
            this.pairLimited = true;
            this.phase = 'needs_pairing';
          } else {
            this.phase = 'offline';
          }
          return;
        }
      }
    }
    if (token === null) {
      this.phase = 'needs_pairing';
      return;
    }
    this.env.hub.setToken(token);
    this.env.hub.onUnauthorized = () => this.lostSession();

    for (;;) {
      try {
        const hello = await this.env.hub.hello();
        if (hello.engine.ready) break;
        this.problem = hello.engine.problem ?? 'unknown';
        this.phase = 'unavailable';
      } catch {
        this.phase = 'offline';
      }
      await this.tick(RETRY_MS);
      if (this.stopped) return;
    }
    this.problem = null;
    // The hub answers and has an engine: what is left is the first read of the fleet, which asks GitHub and can take
    // most of a minute when the hub has only just started. The page says so instead of "connecting".
    this.phase = 'reading';
    await this.refresh();
    if (this.stopped || !this.env.hub.hasToken) return;
    void this.readAbout();
    void this.readAutostart();
    this.guardsAsked = true;
    this.guardsPending = this.guards === null;
    void this.readGuards();
    // It runs for as long as the page: `start` does not wait for it. A start after a stop (a pairing link pasted into
    // the tab) finds the one that ran still going: the kit keeps it and it reads on with the new token.
    void this.followStream();
  }

  private guardsReading = false;

  /**
   * Read the guard mode of the repositories: at the start and whenever the window gets the focus, since it is changed in
   * a terminal, and by the guard itself. A failure leaves what the page holds: the fleet is there without it.
   */
  async readGuards(): Promise<void> {
    if (this.guardsReading) return;
    this.guardsReading = true;
    try {
      const doc = await this.env.hub.guard();
      if (this.live) this.guards = guardsFrom(doc);
    } catch {
      // A hub or an engine that cannot say: nothing new to show.
    } finally {
      this.guardsReading = false;
      this.guardsPending = false;
    }
  }

  /** Whether the hub starts with the login (the switch of the help menu); `null`: no switch. */
  autostart = $state<boolean | null>(null);
  /** The last switch did not go through. */
  autostartFailed = $state(false);

  /**
   * Read the start with the login again: at the start and whenever the window gets the focus, since hub-desktop can
   * switch it too (one state, two switches).
   */
  async readAutostart(): Promise<void> {
    const on = await this.env.hub.autostart();
    if (!this.stopped && this.env.hub.hasToken) this.autostart = on;
  }

  /** The switch of the menu: shows what the system says afterwards. */
  async toggleAutostart(): Promise<void> {
    if (this.autostart === null) return;
    const wanted = !this.autostart;
    try {
      const now = await this.env.hub.setAutostart(wanted);
      this.autostart = now;
      this.autostartFailed = now !== wanted;
    } catch {
      this.autostartFailed = true;
      await this.readAutostart();
    }
  }

  /** The words of the help menu. A hub that cannot say leaves the menu without them. */
  private async readAbout(): Promise<void> {
    await this.askAbout();
  }

  /** What the hub says of itself now, for the window "Versions" (the menu takes it over too); null: it did not answer. */
  async askAbout(): Promise<About | null> {
    try {
      const about = await this.env.hub.about();
      if (!this.stopped && this.env.hub.hasToken) this.about = about;
      return about;
    } catch {
      // Nothing to show: the menu says what it knows.
      return null;
    }
  }

  stop(): void {
    this.stopped = true;
    this.stream.stop();
    this.repoAbort?.abort();
  }

  /**
   * The beat of every loop of this page (a hub that does not answer, a run, a release, a lost stream): wait, and then
   * wait until the page is in front. A tab in the background does not ask the hub every second about what nobody looks
   * at; the loop goes on with its look the moment the page comes back, so what it shows is fresh when it is seen.
   */
  private async tick(ms: number): Promise<void> {
    await this.env.sleep(ms);
    await this.env.whenVisible?.();
  }

  private followStream(): Promise<void> {
    return this.stream.follow({
      fetchFn: this.env.hub.fetcher,
      url: () => this.env.hub.eventsUrl,
      bearer: () => this.env.hub.bearer,
      hasToken: () => this.env.hub.hasToken,
      sleep: (ms) => this.tick(ms),
      // What happened while the stream was down shows in the `hello` that follows: nothing to read yet.
      onOpen: () => {},
      onMessage: (m) => void this.onMessage(m),
      onLost: () => this.lostSession(),
    });
  }

  /** One event of the stream. Returns when what it asked for is read (the tests wait for it). */
  async onMessage(message: SseMessage): Promise<void> {
    if (message.event === STREAM_EVENT) {
      // The answer to a question of this page about a step of the run it holds: kept beside the state of the run,
      // which a read of the hub replaces.
      const request = explainOf(message.data);
      if (request !== null && request.session === this.step.session) {
        this.dropSend();
        this.stepExplain = request;
        this.stepExplainAsked = null;
        // where it would go is shown with the request, before anything can be sent
        void this.readExplainTarget();
      }
      const before = this.step.error;
      const next = fromStream(this.step, message.data);
      // A line of a run the page does not hold: its state is read whole.
      if (isStale(next)) await this.readStep();
      else this.step = next;
      // The run refused a command: a question that waited for its answer got this one.
      if (this.step.error !== before) this.stepExplainAsked = null;
      return;
    }
    if (message.event === 'fleet' || message.event === 'resync') {
      // An event of this hub names no repository: it says that the fleet changed.
      await this.readAgain();
      // Too slow for the lines of a run: its state is read whole.
      if (message.event === 'resync') await this.readStep();
      return;
    }
    if (message.event === 'hello') {
      // The stream was down for a while: what a run did meanwhile is in its state.
      if (this.step.session !== null) await this.readStep();
      // Where the stream stands: another revision than ours came between our read and the stream.
      try {
        const doc = JSON.parse(message.data) as { rev?: unknown };
        if (typeof doc.rev !== 'string' || doc.rev === this.fleet?.rev) return;
      } catch {
        // Not readable: read to be sure.
      }
      await this.readAgain();
    }
  }

  /** The state of the run as the hub holds it; a state older than what the stream brought is not taken. */
  private takeStep(doc: unknown): void {
    const next = fromDocument(doc);
    if (next.session === this.step.session && next.seq < this.step.seq) return;
    // The breakpoints of this page hold while it follows the run; a page that comes later reads them from the hub.
    if (next.session === this.step.session) next.breaks = this.step.breaks;
    // A request for an AI belongs to the run it was built from.
    if (next.session !== this.step.session) {
      this.dropSend();
      this.stepExplain = null;
      this.stepExplainAsked = null;
    }
    this.step = next;
  }

  /** Read where the run stands. A failure leaves what the page holds. */
  async readStep(): Promise<void> {
    try {
      const doc = await this.env.hub.stepState();
      if (this.live) this.takeStep(doc);
    } catch (error) {
      if (this.live) this.stepFailure = messageOf(error);
    }
  }

  override showStep(): void {
    this.stepView = true;
    this.releaseView = false;
    this.machinesView = false;
    this.paletteOpen = false;
    if (this.step.session === null) void this.readStep();
  }

  /** Run a sheet of the open repository step by step: the page shows the run as it starts. */
  override async stepSheet(name: string): Promise<void> {
    const key = this.openKey;
    if (key === null) return;
    this.releaseView = false;
    this.machinesView = false;
    this.stepView = true;
    this.stepFailure = null;
    this.stepStale = false;
    this.stepChosen = null;
    this.stepStarting = name;
    try {
      const doc = await this.env.hub.stepStart(key, name);
      if (this.live) this.takeStep(doc);
    } catch (error) {
      if (this.live) this.stepFailure = messageOf(error);
    } finally {
      if (this.stepStarting === name) this.stepStarting = null;
    }
  }

  /**
   * Show the editor of the test cases of the open repository; it reads the folder `TESTS/cases` at once. Its state and
   * its view are a chunk of their own, loaded when the editor opens: the page does not parse them at every start.
   */
  async showEditor(): Promise<void> {
    const key = this.openKey;
    if (key === null) return;
    this.stepView = false;
    this.releaseView = false;
    this.machinesView = false;
    this.paletteOpen = false;
    if (this.editor?.key !== key) {
      const { Editor } = await import('./editor.svelte');
      // the person may have gone elsewhere while the chunk loaded
      if (this.openKey !== key) return;
      this.editor = new Editor(this.env.hub, key);
    }
    await this.editor?.load();
  }

  /**
   * Go somewhere the editor is not: with changes in its draft the editor asks first (save, drop or stay) and goes on
   * only on save or drop. Returns whether it went now.
   */
  private leaveEditor(go: () => void): boolean {
    const editor = this.editor;
    if (editor?.dirty) {
      editor.exit = go;
      // the question is the editor's: it comes to the front
      this.stepView = false;
      this.releaseView = false;
    this.machinesView = false;
      return false;
    }
    go();
    return true;
  }

  /** Leave the editor for the repository. */
  hideEditor(): void {
    this.leaveEditor(() => (this.editor = null));
  }

  override close(): void {
    this.leaveEditor(() => {
      super.close();
      this.editor = null;
    });
  }

  /** Open a repository; the page also learns of a run through the engine under way, and follows it. */
  override async open(key: string): Promise<void> {
    // another repository: a draft with changes asks first, and the repository opens on save or drop
    if (this.editor?.key !== key && this.editor?.dirty) {
      this.leaveEditor(() => void this.open(key));
      return;
    }
    if (this.editor?.key !== key) this.editor = null;
    // Quietly: a hub without the route, or one that does not answer it now, leaves the page as it is.
    const read = (this.hasStep ? this.readRun(true) : Promise.resolve()).then(() => {
      if (this.run?.running) void this.followRun();
    });
    await super.open(key);
    await read;
  }

  /** Read where the run through the engine stands. A failure leaves what the page holds (and says so, unless quiet). */
  async readRun(quiet = false): Promise<void> {
    try {
      const doc = await this.env.hub.runState();
      if (this.live) this.run = runFrom(doc).run;
    } catch (error) {
      if (this.live && !quiet) this.runFailure = messageOf(error);
    }
  }

  /**
   * Read what the hub knows for a hand-over of the open repository: tasks-desktop on this machine, the tasks that
   * name its findings. A hub that does not answer (an older one, a phone) leaves nothing: the page then only copies.
   */
  async readHandover(): Promise<void> {
    const key = this.openKey;
    if (key === null) return;
    // what was read of another repository says nothing about this one
    if (this.#handoverKey !== key) this.handover = null;
    this.#handoverKey = key;
    try {
      const doc = await this.env.hub.handover(key);
      if (!this.live || this.openKey !== key) return;
      const read = handoverOf(doc);
      // A hub that could not ask this time (another question under way, the engine slow) takes no task from the page
      // that it named before.
      this.handover = read.links === null && this.handover?.links ? { ...read, links: this.handover.links } : read;
    } catch {
      // an older hub, a phone: the page keeps what it has, or only copies
    }
  }

  /** The repository `handover` was read of. */
  #handoverKey: string | null = null;

  /** Ask the hub to open tasks-desktop at "Paste an intent", or at a task; an id that is none is not sent. */
  async openTasks(task?: string): Promise<Opened> {
    if (task !== undefined && !isTaskId(task)) return 'failed';
    try {
      const doc = (await this.env.hub.handoverOpen(task === undefined ? {} : { task })) as { opened?: unknown } | null;
      const opened = doc?.opened;
      return opened === 'intent' || opened === 'task' || opened === 'page' ? opened : 'failed';
    } catch (error) {
      return error instanceof ApiError && error.code === 'not_installed' ? 'not_installed' : 'failed';
    }
  }

  /** Ask the hub to open rules-desktop at a rule; an id that has not the form of one is not sent. */
  async openRule(rule: string): Promise<Opened> {
    if (!isRuleId(rule)) return 'failed';
    try {
      const doc = (await this.env.hub.handoverOpen({ rule })) as { opened?: unknown } | null;
      const opened = doc?.opened;
      return opened === 'rule' || opened === 'page' ? opened : 'failed';
    } catch (error) {
      return error instanceof ApiError && error.code === 'not_installed' ? 'not_installed' : 'failed';
    }
  }

  /**
   * Run the suite of the open repository, or its spec files whose name holds `file`, through the engine; the page
   * follows the run until it ends and then reads the repository again. A file text the hub would refuse is not sent.
   */
  async runStart(file?: string): Promise<void> {
    const key = this.openKey;
    if (key === null) return;
    const text = file?.trim();
    if (text !== undefined && fileTextProblem(text) !== null) return;
    this.runFailure = null;
    try {
      const doc = await this.env.hub.runStart(key, text);
      if (!this.live) return;
      this.run = runFrom(doc).run;
      void this.followRun();
    } catch (error) {
      if (this.live) this.runFailure = messageOf(error);
    }
  }

  /** Take the run a link asks for; a later link replaces an earlier one that was not answered. */
  offerRun(link: RunLink | null): void {
    if (link !== null) this.runOffer = link;
  }

  /**
   * The name of the repository of the run a link asks for, once the fleet is read and has it; `null` while there is
   * nothing to offer (no link, the page not ready, a key the fleet does not know).
   */
  get runOfferName(): string | null {
    const offer = this.runOffer;
    if (offer === null || this.phase !== 'ready') return null;
    return this.fleet?.repos.find((r) => r.key === offer.key)?.name ?? null;
  }

  /** Show the CI state of the commits a link names; a later link replaces an earlier one. */
  showCommits(commits: CommitName[] | null): void {
    if (commits !== null) this.commits = commits;
  }

  /** The commit the assistant released, by the name its repository has in the fleet; `null`: not one of the fleet. */
  get releasedCommit(): CommitName | null {
    const { stage, repo, sha, done } = this.release;
    if (stage !== 'done' || repo === null || sha === null || done === null) return null;
    const row = this.fleet?.repos.find((r) => r.ci_remote?.repo?.toLowerCase() === repo.toLowerCase());
    return row ? { repo: row.name, sha } : null;
  }

  closeCommits(): void {
    this.commits = null;
  }

  /** What the hub says of the CI run of one commit (`lib/commits.ts` folds it). */
  commitCi(key: string, sha: string): Promise<unknown> {
    return this.env.hub.commitCi(key, sha);
  }

  /** How often the functions of a repository ran (`lib/usage.ts` folds it). */
  usage(key: string, signal: AbortSignal): Promise<unknown> {
    return this.env.hub.usage(key, signal);
  }

  /** The functions and classes of a repository (`lib/code.ts` folds them). */
  targets(key: string, signal: AbortSignal): Promise<unknown> {
    return this.env.hub.targets(key, signal);
  }

  /** The finding of one of these functions, for a task. */
  usageFinding(key: string, id: string): Promise<unknown> {
    return this.env.hub.usageFinding(key, id);
  }

  /** The person dropped the run a link asked for. */
  dismissRunOffer(): void {
    this.runOffer = null;
  }

  /**
   * The person confirmed the run a link asked for: open its repository and start the run there, the same as its
   * button. A key the fleet does not know starts nothing; neither does a repository that did not open (a draft of the
   * editor with changes asks first, and the run is then the person's to start).
   */
  async confirmRunOffer(): Promise<void> {
    const offer = this.runOffer;
    this.runOffer = null;
    if (offer === null || this.phase !== 'ready' || !this.fleet?.repos.some((r) => r.key === offer.key)) return;
    this.hideRelease();
    this.hideStep();
    // The repository is open as soon as its key is: the run starts then, while its results and sheets are still read.
    const opening = this.open(offer.key);
    if (this.openKey === offer.key) await this.runStart(offer.file ?? undefined);
    await opening;
  }

  /**
   * Run the cases of an execution list of the open repository, in the order of the list, through the engine; the page
   * follows the run until it ends (the editor shows how each case ended). False when the hub refused the start.
   */
  async runList(list: string): Promise<boolean> {
    const key = this.openKey;
    if (key === null) return false;
    this.runFailure = null;
    try {
      const doc = await this.env.hub.runList(key, list);
      if (!this.live) return false;
      this.run = runFrom(doc).run;
      void this.followRun();
      return true;
    } catch (error) {
      if (this.live) this.runFailure = messageOf(error);
      return false;
    }
  }

  /**
   * Abort the run under way (the hub ends the engine and everything it started); the page follows it to its end.
   * A run that ended in between is not a failure of the page: it reads where the run stands.
   */
  async runAbort(): Promise<void> {
    if (!this.run?.running) return;
    this.runFailure = null;
    try {
      const doc = await this.env.hub.runAbort();
      if (!this.live) return;
      this.run = runFrom(doc).run;
      void this.followRun();
    } catch (error) {
      if (!this.live) return;
      if (error instanceof ApiError && error.status === 409) await this.readRun();
      else this.runFailure = messageOf(error);
    }
  }

  /** Ask where the run stands until it ended; then the repository is read again. One follower at a time. */
  private async followRun(): Promise<void> {
    if (this.following) return;
    this.following = true;
    try {
      while (this.live && this.run?.running) {
        await this.tick(RUN_POLL_MS);
        if (!this.live) return;
        await this.readRun();
      }
      if (this.live) await this.readAgain();
      // the engine kept the result of each case the run ran: the editor of the repository shows them
      if (this.live && this.editor !== null && this.run?.key === this.editor.key) await this.editor.readChanged();
    } finally {
      this.following = false;
    }
  }

  /**
   * Run a test case of the editor step by step, in the editor (the page stays where it is). The breakpoints the editor
   * keeps go to the run before anything else; `go` runs on at once (to the first breakpoint or the end), without it the
   * run waits before its first step. False when the hub refused the start (`stepFailure` says why).
   */
  async stepCase(file: string, breaks: readonly number[], go: boolean): Promise<boolean> {
    const key = this.openKey;
    if (key === null) return false;
    this.stepFailure = null;
    this.stepChosen = null;
    try {
      const doc = await this.env.hub.stepStartCase(key, file);
      if (!this.live) return false;
      this.takeStep(doc);
    } catch (error) {
      if (this.live) this.stepFailure = messageOf(error);
      return false;
    }
    this.step = { ...this.step, breaks: [...breaks].sort((a, b) => a - b) };
    for (const n of this.step.breaks) await this.stepCommand({ command: 'break', n });
    if (go) {
      // `continue` is for a stop: the first one of the run, which comes after the answer of the start. The stream
      // brings it, a read of the state every 200 ms as well, for half a minute.
      for (let i = 0; i < 150 && this.live && this.step.running && this.step.stop === null; i++) {
        await this.tick(200);
        await this.readStep();
      }
      await this.stepCommand({ command: 'continue' });
    }
    return this.stepFailure === null;
  }

  /**
   * One command to the run; what the hub answers is where the run stands now. A command that sends the run on goes
   * with the stop this page shows, and not at all when the run waits at none: the hub takes one such command per
   * stop. When another window gave it first (`stale`), nothing ran twice: the page reads where the run stands and
   * says so (`stepStale`).
   */
  async stepCommand(command: StepCommand): Promise<void> {
    this.stepFailure = null;
    this.stepStale = false;
    let sent: StepCommandSent = command;
    // these send the run on from a stop: they are for one stop, and the hub wants its number
    if (/^(next|continue|until|answer)$/.test(command.command)) {
      const stop = this.step.stop;
      if (stop === null) return;
      sent = { ...command, stop };
    }
    try {
      const doc = await this.env.hub.stepCommand(sent);
      if (this.live) this.takeStep(doc);
    } catch (error) {
      if (!this.live) return;
      if (error instanceof ApiError && error.code === 'stale') {
        this.stepStale = true;
        await this.readStep();
      } else this.stepFailure = messageOf(error);
    }
  }

  /** Run this step; to a question this is a no. Nothing while no stop waits (`stepCommand`). */
  stepNext(): Promise<void> {
    return this.step.question ? this.stepAnswer(false, '') : this.stepCommand({ command: 'next' });
  }

  /** Yes to the question; nothing without one. */
  stepYes(): Promise<void> {
    return this.step.question ? this.stepAnswer(true, '') : Promise.resolve();
  }

  /** The answer to the question, with a note. */
  stepAnswer(yes: boolean, text: string): Promise<void> {
    const note = text.trim();
    return this.stepCommand(note ? { command: 'answer', yes, text: note } : { command: 'answer', yes });
  }

  /**
   * A note on the step where the run stands, at any time while it runs (testing.nvim takes it at once). An empty note
   * or one over `NOTE_MAX_BYTES` (`noteProblem`) is not sent: false, so that the page keeps what was typed.
   */
  stepNote(text: string): Promise<boolean> {
    if (!this.step.running || noteProblem(text) !== null) return Promise.resolve(false);
    return this.stepCommand({ command: 'note', text: text.trim() }).then(() => this.stepFailure === null);
  }

  /**
   * Ask the run for the request an AI would get about step `n`: what it does, what to watch out for, or what its
   * result means. testing.nvim builds it and answers on the stream; the page shows it. Nothing is sent to an AI, here
   * or in the hub. Only while the run waits (paused, or for an answer): that is when it reads the command.
   */
  async stepExplainAsk(n: number, kind: ExplainKind): Promise<void> {
    if (!this.step.running || (this.step.paused === null && this.step.question === null)) return;
    // a new question ends the one before it: its answer would stand under another request
    this.dropSend();
    this.stepExplain = null;
    this.stepExplainAsked = { n, kind };
    // What the run refused before is not the answer to this question: the same words again must count as new.
    if (this.step.error !== null) this.step = { ...this.step, error: null };
    await this.stepCommand({ command: 'explain', n, kind });
    if (this.stepFailure !== null) this.stepExplainAsked = null;
  }

  /**
   * Forget the answer and a send under way: what comes back later belongs to no shown request. The send is ended in
   * the hub too. Without that it would go on for a request nobody looks at, with no button left to end it, and hold
   * the place of the next one.
   */
  private dropSend(): void {
    if (this.stepSending) void this.cancelSend();
    this.sendingFor = null;
    this.sendSeq += 1;
    this.stepSending = false;
    this.stepSent = null;
    this.stepSendProblem = null;
  }

  /** Ask the hub where the shown request would go. It asks the entry of ai.nvim without sending anything. */
  async readExplainTarget(): Promise<void> {
    const seq = ++this.targetSeq;
    this.stepTarget = { state: 'unknown' };
    let target: ExplainTarget;
    try {
      target = targetOf(await this.env.hub.explainTarget());
    } catch (error) {
      target = { state: 'refused', dataClass: '', kind: 'failed', message: messageOf(error) };
    }
    if (this.live && seq === this.targetSeq) this.stepTarget = target;
  }

  /**
   * Send the shown request to the AI the hub named, on a click and never by itself. The page names the step and
   * the kind; the hub sends the request the run built for them, or refuses when it holds another one. Nothing
   * while no target is known, while a send is under way, or without a shown request.
   */
  async stepExplainSend(): Promise<void> {
    const request = this.stepExplain;
    if (request === null || this.stepSending || this.stepTarget.state !== 'ready') return;
    this.dropSend();
    const seq = this.sendSeq;
    this.stepSending = true;
    this.sendingFor = { session: request.session, seq: request.seq };
    let sent: ExplainAnswer | null = null;
    let problem: string | null = null;
    try {
      sent = answerOf(await this.env.hub.explainSend(request.session, request.seq, request.n, request.kind), request.n, request.kind);
      if (sent === null) problem = 'the hub answered with something else than an answer';
    } catch (error) {
      // Ended by the person: no answer and nothing to report. A refusal of the hub is said in its own words, without
      // its code in front (the line on the page already says that no answer came).
      if (error instanceof ApiError) problem = error.code === 'cancelled' ? null : error.message;
      else problem = messageOf(error);
    }
    if (!this.live || seq !== this.sendSeq) return;
    this.sendingFor = null;
    this.stepSending = false;
    this.stepSent = sent;
    this.stepSendProblem = problem;
  }

  /** End the request that is with the AI. The send itself then comes back as ended. */
  async stepExplainCancel(): Promise<void> {
    if (this.stepSending) await this.cancelSend();
  }

  /** Tell the hub to end the request this page sent; it ends no other one. */
  private async cancelSend(): Promise<void> {
    const which = this.sendingFor;
    if (which === null) return;
    try {
      await this.env.hub.explainCancel(which.session, which.seq);
    } catch {
      // the send says what became of it
    }
  }

  /** Run on from a stop; nothing while a step runs or a question waits. */
  stepContinue(): Promise<void> {
    return this.step.question ? Promise.resolve() : this.stepCommand({ command: 'continue' });
  }

  /** Run on up to the chosen step; nothing when it is not a later one. */
  stepUntil(): Promise<void> {
    const n = this.stepChosen;
    if (n === null || n <= (this.step.at ?? 0) || this.step.question) return Promise.resolve();
    return this.stepCommand({ command: 'until', n });
  }

  /** A breakpoint on the step, or none: the page keeps it, and the run holds it in every size. */
  stepToggleBreak(n: number | null = this.stepChosen): Promise<void> {
    if (n === null) return Promise.resolve();
    const set = !this.step.breaks.includes(n);
    this.step = { ...this.step, breaks: set ? [...this.step.breaks, n].sort((a, b) => a - b) : this.step.breaks.filter((b) => b !== n) };
    return this.stepCommand({ command: set ? 'break' : 'clear', n });
  }

  stepAbort(): Promise<void> {
    return this.stepCommand({ command: 'abort' });
  }

  /** The picture of a step of the run, for the tile. */
  stepImage(size: string, n: number, kind: 'image' | 'shot', signal?: AbortSignal): Promise<Blob> {
    return this.env.hub.stepImage(size, n, kind, signal);
  }

  /**
   * Open the release assistant at its first step; with `repo` (the repository of a red CI run) at its commits, when
   * the assistant offers that repository; with `sha` too (the commit of a run the runner guard refused) at the review
   * of that commit. Only the place is filled in: the tick and the release stay with the person, and a commit that is
   * no longer one to release is said, never swapped for another.
   */
  override showRelease(repo?: string, sha?: string): void {
    this.releaseView = true;
    this.stepView = false;
    this.machinesView = false;
    this.paletteOpen = false;
    this.release = emptyWizard();
    void this.releaseStart(++this.releaseOpened, repo, sha);
  }

  /** One step of the assistant: `ask` asks the hub, `take` folds a good answer into the state. */
  private async releaseStep(ask: () => Promise<unknown>, take: (doc: unknown) => void): Promise<void> {
    const mine = ++this.releaseAsked;
    this.release = { ...this.release, busy: true, failure: null };
    try {
      const doc = await ask();
      if (!this.live || mine !== this.releaseAsked) return;
      this.release = { ...this.release, busy: false };
      take(doc);
    } catch (error) {
      if (!this.live || mine !== this.releaseAsked) return;
      this.release = { ...this.release, busy: false, failure: messageOf(error) };
    }
  }

  /**
   * The repositories of the first step. The hub does one step at a time and refuses a second one: the assistant opened
   * again while it still reads (another tab and back) takes the reading that is under way.
   */
  private releaseRepos(): Promise<unknown> {
    this.releaseReading ??= this.env.hub.releaseRepos().finally(() => (this.releaseReading = null));
    return this.releaseReading;
  }

  /** What the engine says when a step did not go through; `null` when it did. */
  private static releaseProblem(read: { exit: number | null; problem: string | null }): string | null {
    return read.exit === 0 ? null : (read.problem ?? `exit ${read.exit ?? '?'}`);
  }

  /**
   * The way of one opening (`opened`) to the place it was asked for. After every wait it goes on only while it is
   * still the opening that counts: the assistant may have been opened again meanwhile, for another repository, and
   * what this one would say or choose then belongs to nothing on the page.
   */
  private async releaseStart(opened: number, repo?: string, sha?: string): Promise<void> {
    const current = (): boolean => this.live && opened === this.releaseOpened;
    await this.releaseStep(
      () => this.releaseRepos(),
      (doc) => {
        const read = reposFrom(doc);
        this.release = { ...this.release, repos: read.repos, failure: App.releaseProblem(read) };
      },
    );
    if (!current() || repo === undefined || this.release.stage !== 'repo' || this.release.repos === null) return;
    const wanted = repo.toLowerCase();
    const offered = this.release.repos.find((r) => r.name.toLowerCase() === wanted);
    if (!offered) {
      // asked for by a commit that waits: said, since the first step alone would not tell why nothing opened
      if (sha !== undefined && this.release.failure === null) this.release = { ...this.release, absent: repo };
      return;
    }
    await this.releaseChooseRepo(offered.name);
    if (!current() || sha === undefined) return;
    // read anew: the step above changed it
    const now: Wizard = this.release;
    if (now.stage !== 'commit' || now.repo !== offered.name || now.commits === null) return;
    if (now.commits.some((c) => c.sha === sha && !c.released)) await this.releaseChooseCommit(sha);
    else this.release = { ...now, moved: sha };
  }

  /** Step 1 is done: this repository. Its commits are read. */
  async releaseChooseRepo(name: string): Promise<void> {
    if (this.release.busy || !this.release.repos?.some((r) => r.name === name && r.guard !== 'solo')) return;
    this.release = { ...this.release, stage: 'commit', repo: name, commits: null, sha: null, review: null, looked: false, done: null, doneProblem: null, moved: null, absent: null };
    await this.releaseStep(
      () => this.env.hub.releaseCommits(name),
      (doc) => {
        const read = commitsFrom(doc);
        this.release = { ...this.release, commits: read.commits, failure: App.releaseProblem(read) };
      },
    );
  }

  /** Step 2 is done: this commit, by its full id. Its review aid is read; only what the hub answers for it counts. */
  async releaseChooseCommit(sha: string): Promise<void> {
    const repo = this.release.repo;
    if (this.release.busy || repo === null || !isFullSha(sha)) return;
    this.release = { ...this.release, stage: 'review', sha, review: null, looked: false, done: null, doneProblem: null, moved: null };
    await this.releaseStep(
      () => this.env.hub.releaseShow(repo, sha),
      (doc) => {
        const read = reviewFrom(doc);
        const review = read.review?.sha === sha ? read.review : null;
        this.release = { ...this.release, review, failure: review ? null : (App.releaseProblem(read) ?? 'the hub gave no review aid for this commit') };
      },
    );
  }

  /** The person says whether they looked at what the commit changes. */
  releaseLooked(looked: boolean): void {
    if (this.release.stage === 'review' && this.release.review !== null) this.release = { ...this.release, looked };
  }

  /** Step 3 is done: on to the question, only with a review aid that was looked at. */
  releaseToConfirm(): void {
    const w = this.release;
    if (w.busy || w.stage !== 'review' || w.review === null || !w.looked) return;
    this.release = { ...w, stage: 'confirm', failure: null };
  }

  /** One step back; what was chosen in the step that is left is forgotten. */
  releaseBack(): void {
    const w = this.release;
    if (w.busy) return;
    if (w.stage === 'commit') this.release = { ...w, stage: 'repo', repo: null, commits: null, failure: null, moved: null };
    else if (w.stage === 'review') this.release = { ...w, stage: 'commit', sha: null, review: null, looked: false, failure: null };
    else if (w.stage === 'confirm') this.release = { ...w, stage: 'review', failure: null };
  }

  /**
   * The release: the commit of the review aid on the page, after the question. The hub hands it to the engine only
   * when it handed out that aid last; what the engine did is the last step.
   */
  async releaseDo(): Promise<void> {
    const w = this.release;
    if (w.busy || w.stage !== 'confirm' || w.repo === null || w.sha === null || w.review === null || w.review.sha !== w.sha || !w.looked) return;
    const { repo, sha } = w;
    await this.releaseStep(
      async () => {
        await this.env.hub.releaseCommit(repo, sha);
        // The hub started it and answers at once; the release runs on there, whatever becomes of this page. A look
        // that fails does not stop it either: the page looks again, and after some misses says that it does not know.
        let misses = 0;
        for (;;) {
          let read: ReturnType<typeof outcomeFrom> | null = null;
          try {
            read = outcomeFrom(await this.env.hub.releaseOutcome());
          } catch (error) {
            misses += 1;
            if (misses >= RELEASE_POLL_MISSES || !this.live) return { lost: messageOf(error) };
          }
          if (read !== null) {
            misses = 0;
            if (read.state !== 'pending') return read;
          }
          await this.tick(RELEASE_POLL_MS);
          if (!this.live) return read ?? { lost: 'the page was left' };
        }
      },
      (answer) => {
        const lost = (answer as { lost?: string }).lost;
        const read = lost === undefined ? (answer as ReturnType<typeof outcomeFrom>) : null;
        // Only the outcome of the release this page started: another one's (a second tab) is not this one's result.
        const mine = read !== null && read.repo?.toLowerCase() === repo.toLowerCase() && read.sha === sha;
        if (read !== null && mine && read.state === 'done') {
          this.release = { ...this.release, stage: 'done', done: read.done, doneProblem: App.releaseProblem(read), doneUnknown: false };
          // Released and every run of the commit started again: the row stops saying that it waits. With a run that
          // could not be started, or none to start, it keeps waiting: the refused run is still the newest one.
          const done = read.done;
          if (done !== null && (done.recorded || done.already) && done.reruns.length > 0 && done.reruns.every((r) => r.ok)) {
            this.released = { ...this.released, [repo.toLowerCase()]: sha };
          }
        } else if (read !== null && mine && read.state === 'failed') {
          this.release = { ...this.release, stage: 'done', done: null, doneProblem: read.error, doneUnknown: false };
        } else {
          // Started, and what became of it is not known here: not "released", and not "not released".
          this.release = { ...this.release, stage: 'done', done: null, doneProblem: lost ?? null, doneUnknown: true };
        }
      },
    );
  }

  /**
   * Sign this tab's session out: the hub is asked to end it (its streams end with it), and the page goes to the
   * pairing state whatever the hub answers, also when it does not answer at all.
   */
  async signOut(): Promise<void> {
    await signOut(
      () => this.env.hub.post('/api/session/logout', {}),
      () => this.lostSession(),
    );
  }

  private lostSession(): void {
    safe(() => this.env.session.removeItem(TOKEN_KEY));
    this.env.hub.setToken(null);
    this.stream.cut();
    this.repoAbort?.abort();
    this.phase = 'needs_pairing';
    this.paletteOpen = false;
    this.about = null;
    this.guards = null;
    this.fleet = null;
    this.etag = null;
    this.step = emptyStep();
    this.stepFailure = null;
    this.dropSend();
    this.stepExplain = null;
    this.stepExplainAsked = null;
    this.run = null;
    this.runFailure = null;
    this.release = emptyWizard();
    this.releaseAsked += 1;
    this.releaseOpened += 1;
    this.released = {};
    // the session is gone: the editor cannot save, so nothing is asked
    this.editor = null;
    this.close();
  }
}
