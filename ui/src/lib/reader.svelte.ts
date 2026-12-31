// What the page reads, whatever it reads from: the fleet, the repository that is open with its findings, the filter and
// the palette. The views know this and nothing of a transport. `App` (app.svelte.ts) reads the hub with a session and an
// event stream; `WebReader` (web/web-reader.svelte.ts) reads a folder. Reads are single-flight: a read that is under way
// is not asked again, an older answer never replaces a newer one.

import type { PaletteItem } from 'appkit-ui/palette';
import type { App } from './app.svelte';
import type { Fleet, RepoDoc } from './contract';
import type { Guards, Released } from './guard';
import { DEFAULT_PERIOD, type Period } from './machineHistory';
import { machineNamed, machinesFrom, type MachinesView } from './machines';
import { RunList } from './runList.svelte';
import { findingsOf, type Finding } from './model';
import { ApiError, type About, type TestingSource } from './source';

export type Phase = 'starting' | 'reading' | 'needs_pairing' | 'offline' | 'unavailable' | 'ready' | 'failed';

/** The short word of a failure, never more of its text than its message. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) return `${error.code}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

export class Reader {
  /**
   * The page on the hub, for a view all pages share; `null` for a folder and a phone. Not `instanceof App`: that takes
   * the whole state of that page into the bundle of the others.
   */
  onHub(): App | null {
    return null;
  }

  phase = $state<Phase>('starting');
  failure = $state<string | null>(null);

  fleet = $state<Fleet | null>(null);
  protected etag: string | null = null;
  onlyRed = $state(false);
  /** The fleet shows only the repositories whose commit waits for a release (`waitsFor`). */
  onlyWaiting = $state(false);
  /** The commits this page released with their runs started again (`restartedFor`); a page that only reads has none. */
  released = $state<Released>({});
  query = $state('');

  /** The repository that is open, by its key; its document once it is read. */
  openKey = $state<string | null>(null);
  repo = $state<RepoDoc | null>(null);
  repoFailure = $state<string | null>(null);
  /** The findings of the open repository (`null` until read); a failure of this read never takes the repository. */
  findings = $state<Finding[] | null>(null);
  findingsFailure = $state<string | null>(null);
  /** The test sheets of the open repository, by name (`null` until read); only a source with the capability `step`. */
  sheets = $state<string[] | null>(null);
  sheetsFailure = $state<string | null>(null);
  /** The page shows the stepped run instead of the fleet or a repository (the hub only). */
  stepView = $state(false);
  /** The page shows the release assistant for the runner guard instead (the hub only). */
  releaseView = $state(false);

  /** The page shows the machines of the pool instead of the fleet (a hub and a phone through a hub). */
  machinesView = $state(false);
  /** The machines as last read; `null` until read. */
  machines = $state<MachinesView | null>(null);
  /** The machines are being read now. */
  machinesBusy = $state(false);
  /** The machines could not be asked of the hub at all (no answer, no session); the hub's own words are in `machines`. */
  machinesFailure = $state<string | null>(null);
  protected machinesAbort: AbortController | null = null;
  /** The period the page asks for; the one of the figures it shows is `machines.days`. */
  machinesPeriod = $state<Period>(DEFAULT_PERIOD);
  /** The machines themselves are being asked now (the button), which takes seconds. */
  machinesAsking = $state(false);
  /** How often the machines were asked with success: a list of runs is read again then, not at every read of the figures. */
  machinesAsked = $state(0);
  /** The machine whose page is open, by its id; `null`: the overview of all. */
  machineOpen = $state<string | null>(null);
  /** The machine a link names, until the list was read and its page is open; it stays when the list has none like it. */
  machineAsked = $state<string | null>(null);
  /** The name of a link that came before the page was ready. */
  private machineLink: string | null = null;

  /** The runner guard of the repositories (the page on the hub only); `null`: nothing to show, the views leave it out. */
  guards = $state<Guards | null>(null);
  /** The first answer about the guard is still out: the fleet keeps its column, or the others move when it comes. */
  guardsPending = $state(false);
  /** The guard is asked for here: the fleet keeps its column, also when no answer comes (then no mode is known). */
  guardsAsked = $state(false);

  /** What this build and its engine are (the help menu); `null` until read, and when the source does not say. */
  about = $state<About | null>(null);
  paletteOpen = $state(false);

  private machinesReading: Period | null = null;
  protected stopped = false;
  protected reading: Promise<void> | null = null;
  protected repoAbort: AbortController | null = null;

  constructor(protected readonly source: TestingSource) {}

  /** Whether this source has findings at all: without, the views leave them out. */
  get hasFindings(): boolean {
    return this.source.capabilities.findings;
  }

  /** Whether this source can run a test sheet step by step: without, the views offer none. */
  get hasStep(): boolean {
    return this.source.capabilities.step;
  }

  /** Whether this source can say which machines take runs: without, the views offer no such tab. */
  get hasMachines(): boolean {
    return this.source.capabilities.machines && this.source.machines !== undefined;
  }

  /** Show the machines of the pool and read them; reading is a request the hub answers within a time limit. */
  showMachines(): void {
    this.machinesView = true;
    this.machineOpen = null;
    this.machineAsked = null;
    this.stepView = false;
    this.releaseView = false;
    this.paletteOpen = false;
    void this.readMachines();
  }

  /** Leave the machines for the fleet or the open repository. */
  hideMachines(): void {
    this.machinesView = false;
    this.machineOpen = null;
    this.machineAsked = null;
  }

  /** Show the machine another app names (`readMachineLink`), as soon as the page is ready and the list is read. */
  followMachine(name: string | null): void {
    if (name === null) return;
    if (this.phase !== 'ready') {
      this.machineLink = name;
      return;
    }
    if (!this.hasMachines) return;
    this.showMachines();
    this.machineAsked = name;
  }

  /** The name of a link the list that was read has no machine for. */
  get machineMissing(): string | null {
    const [name, view] = [this.machineAsked, this.machines];
    return name !== null && view?.status === 'ok' && machineNamed(view, name) === null ? name : null;
  }

  private openAsked(): void {
    if (this.machineAsked === null || this.machines?.status !== 'ok') return;
    const machine = machineNamed(this.machines, this.machineAsked);
    if (machine === null) return;
    // without a history there is no page of one machine: the list shows it
    if (machine.history !== null) this.machineOpen = machine.id;
    this.machineAsked = null;
  }

  /** The page of one machine, from the overview or from a repository. */
  showMachine(id: string): void {
    if (!this.machinesView) this.showMachines();
    this.machineOpen = id;
    this.machineAsked = null;
  }

  /** The figures over another period. */
  setPeriod(period: Period): void {
    this.machinesPeriod = period;
    void this.readMachines();
  }

  /** A list of single runs, for a view that shows one. */
  machineRunList(): RunList {
    return new RunList((ask, signal) => this.source.machineRuns?.(ask, signal) ?? Promise.resolve(null), messageOf);
  }

  /**
   * Read the machines; a read under way is replaced, an older answer never counts. What was read stays on a failure.
   * `refresh` has the machines asked, and no plain read of the same period (the focus of the window) takes its place.
   */
  async readMachines(refresh = false): Promise<void> {
    const ask = this.source.machines;
    if (!ask) return;
    const days = this.machinesPeriod;
    if (!refresh && this.machinesAsking && this.machinesReading === days) return;
    this.machinesReading = days;
    this.machinesAsking = refresh;
    this.machinesAbort?.abort();
    const abort = new AbortController();
    this.machinesAbort = abort;
    this.machinesBusy = true;
    try {
      const doc = await ask.call(this.source, refresh ? { days, refresh } : { days }, abort.signal);
      if (abort.signal.aborted || !this.live) return;
      const next = machinesFrom(doc);
      const held = this.machines;
      // The hub holds a list per period: a period it never read gives none, and the page keeps the one it shows.
      const lost = next.status !== 'ok' && next.fetched === null && held !== null && held.fetched !== null;
      this.machines = lost ? { ...held, status: next.status, stale: true } : next;
      if (refresh && next.status === 'ok') this.machinesAsked += 1;
      this.machinesFailure = null;
      this.openAsked();
    } catch (error) {
      if (abort.signal.aborted || !this.live) return;
      this.machinesFailure = messageOf(error);
    } finally {
      if (this.machinesAbort === abort) {
        this.machinesBusy = false;
        this.machinesAsking = false;
        this.machinesAbort = null;
      }
    }
  }

  /** Show the stepped run (`App` has one; a folder has none, so this does nothing). */
  showStep(): void {}

  /** Leave the stepped run for the fleet or the open repository; the run goes on. */
  hideStep(): void {
    this.stepView = false;
  }

  /** Show the release assistant for the runner guard (`App` has one; a folder has none, so this does nothing). */
  showRelease(_repo?: string, _sha?: string): void {}

  /** Leave the release assistant for the fleet or the open repository. */
  hideRelease(): void {
    this.releaseView = false;
  }

  /** Run a sheet of the open repository step by step (`App`); a folder cannot. */
  stepSheet(_name: string): Promise<void> {
    return Promise.resolve();
  }

  /** Whether an answer that comes in now still counts. */
  protected get live(): boolean {
    return !this.stopped;
  }

  /** The fleet, and the repository that is open, which stays on the page while it is read. */
  protected async readAgain(): Promise<void> {
    // A read under way may have been answered before this change: it is waited for, not joined.
    if (this.reading) await this.reading;
    await this.refresh();
    const key = this.openKey;
    if (key === null || this.stopped) return;
    const abort = new AbortController();
    this.repoAbort?.abort();
    this.repoAbort = abort;
    try {
      const doc = await this.source.repo(key, abort.signal);
      if (abort.signal.aborted || this.openKey !== key) return;
      this.repo = doc;
      this.repoFailure = null;
    } catch (error) {
      if (abort.signal.aborted || this.openKey !== key) return;
      // What was read stays: a failure of this read only replaces a repository the page does not hold yet.
      if (this.repo === null) this.repoFailure = messageOf(error);
    }
    await this.readFindings(key, abort.signal);
  }

  /** The sheets of the repository `key`, which is open; an answer for another one, or an aborted read, is dropped. */
  private async readSheets(key: string, signal: AbortSignal): Promise<void> {
    if (!this.source.sheets) return;
    try {
      const names = await this.source.sheets(key, signal);
      if (signal.aborted || this.openKey !== key) return;
      this.sheets = names;
      this.sheetsFailure = null;
    } catch (error) {
      if (signal.aborted || this.openKey !== key) return;
      if (this.sheets === null) this.sheetsFailure = messageOf(error);
    }
  }

  /** The findings of the repository `key`, which is open; an answer for another one, or an aborted read, is dropped. */
  private async readFindings(key: string, signal: AbortSignal): Promise<void> {
    if (!this.source.finding) return;
    try {
      const doc = await this.source.finding(key, signal);
      if (signal.aborted || this.openKey !== key) return;
      this.findings = findingsOf(doc);
      this.findingsFailure = null;
    } catch (error) {
      if (signal.aborted || this.openKey !== key) return;
      // What was read stays, as with the repository.
      if (this.findings === null) this.findingsFailure = messageOf(error);
    }
  }

  /** What the person asks for: the fleet, and the repository that is open with its findings. */
  reload(): Promise<void> {
    return this.readAgain();
  }

  /** Read the fleet again; a read under way is joined, not doubled. */
  refresh(): Promise<void> {
    this.reading ??= this.readFleet().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async readFleet(): Promise<void> {
    try {
      const result = await this.source.fleet(this.etag);
      if (!this.live) return;
      if (result.kind === 'fresh') {
        this.fleet = result.doc;
        this.etag = result.etag;
      }
      this.failure = null;
      this.phase = 'ready';
      const link = this.machineLink;
      this.machineLink = null;
      this.followMachine(link);
    } catch (error) {
      if (!this.live) return;
      this.failure = messageOf(error);
      // A fleet that was read stays on the page; without one the page says why there is none.
      if (this.fleet === null) this.phase = 'failed';
    }
  }

  /** Open a repository by its key of the fleet; an older read of another one is dropped. */
  async open(key: string): Promise<void> {
    this.repoAbort?.abort();
    const abort = new AbortController();
    this.repoAbort = abort;
    this.openKey = key;
    this.repo = null;
    this.repoFailure = null;
    this.findings = null;
    this.findingsFailure = null;
    this.sheets = null;
    this.sheetsFailure = null;
    const findings = this.readFindings(key, abort.signal);
    const sheets = this.readSheets(key, abort.signal);
    try {
      const doc = await this.source.repo(key, abort.signal);
      if (abort.signal.aborted || this.openKey !== key) return;
      this.repo = doc;
    } catch (error) {
      if (abort.signal.aborted || this.openKey !== key) return;
      this.repoFailure = messageOf(error);
    }
    await findings;
    await sheets;
  }

  close(): void {
    this.repoAbort?.abort();
    this.openKey = null;
    this.repo = null;
    this.repoFailure = null;
    this.findings = null;
    this.findingsFailure = null;
    this.sheets = null;
    this.sheetsFailure = null;
    this.stepView = false;
    this.releaseView = false;
    this.hideMachines();
  }

  openPalette(): void {
    this.paletteOpen = true;
  }

  closePalette(): void {
    this.paletteOpen = false;
  }

  /** The choice in the palette: an action runs, a repository opens. */
  async choose(item: PaletteItem): Promise<void> {
    this.paletteOpen = false;
    if (item.kind === 'action') await item.action.run();
    else await this.open(item.id);
  }
}
