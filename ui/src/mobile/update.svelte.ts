// The update of testing mobil, as the page shows it: what the shell says (mobile/src/update.rs), which step is next, and
// why one was not done. Nothing here starts by itself but one look when the app opens, and that only when the person
// switched it on (the shell decides).

import type { Key } from '../lib/i18n';
import { MOBILE_DICTIONARIES } from '../lib/i18n-mobile';
import { ShellError, type Shell, type UpdateState } from './shell';

/** Reasons that say the same to the person: what is published is not an update of this app. */
const NOT_OURS: readonly string[] = ['elsewhere', 'malformed', 'not_newer', 'other_app', 'other_version', 'unfit'];
/** A broken or replaced download: looking again helps. */
const AGAIN: readonly string[] = ['checksum', 'missing', 'not_there', 'size'];

/** The words of a reason; `null` when the person ended the step and knows it. */
export function updateProblem(kind: string): Key | null {
  if (kind === 'cancelled' || kind === 'busy') return null;
  const word = NOT_OURS.includes(kind) ? 'not_ours' : AGAIN.includes(kind) ? 'again' : kind;
  const key = `mobile.update.err.${word}`;
  return (key in MOBILE_DICTIONARIES.en ? key : 'mobile.update.err.failed') as Key;
}

/** What the one button does next; `null` when there is nothing to do. */
export type UpdateStep = 'load' | 'stop' | 'allow' | 'install' | null;

/** A tap that comes this soon after the load began is the second one of a double tap, not a wish to stop. */
const DOUBLE_TAP_MS = 500;

export class UpdateModel {
  info = $state<UpdateState | null>(null);
  problem = $state<Key | null>(null);
  /** What came of the last step, when it is no problem. */
  outcome = $state<Key | null>(null);
  looking = $state(false);
  /** Android does not let this app install yet. */
  private forbidden = $state(false);
  private working = $state(false);
  private loadBegan = 0;

  constructor(
    private readonly shell: Shell,
    private readonly every = 400,
  ) {}

  get step(): UpdateStep {
    if (this.info === null || !this.info.supported || this.info.found === null) return null;
    if (this.info.loading) return 'stop';
    if (this.forbidden) return 'allow';
    return this.info.loaded ? 'install' : 'load';
  }

  /** The app was opened. Whatever goes wrong here nobody asked for, so it is not said. */
  async open(): Promise<void> {
    this.info = await this.shell.updateState().catch(() => null);
    if (this.info?.supported) this.info = await this.shell.updateOpened().catch(() => this.info);
    // A page that was opened again while the shell loads: follow it to its end.
    if (this.info?.loading) void this.watch(() => this.info?.loading === true);
  }

  /** Do a step of the shell; its answer is the new state, its refusal the problem. */
  private async run(step: () => Promise<UpdateState>): Promise<boolean> {
    this.problem = null;
    this.outcome = null;
    try {
      this.info = await step();
      return true;
    } catch (error) {
      const kind = error instanceof ShellError ? error.kind : 'failed';
      this.forbidden = kind === 'not_allowed';
      this.problem = updateProblem(kind);
      this.info = await this.shell.updateState().catch(() => this.info);
      return false;
    }
  }

  async look(): Promise<void> {
    if (this.looking || this.working) return;
    this.looking = true;
    try {
      if ((await this.run(() => this.shell.updateLook())) && this.info?.found === null) this.outcome = 'mobile.update.newest';
    } finally {
      this.looking = false;
    }
  }

  /** The one button: whatever is next. */
  async next(): Promise<void> {
    const step = this.step;
    if (step === 'stop') {
      if (Date.now() - this.loadBegan > DOUBLE_TAP_MS) await this.shell.updateStop().catch(() => undefined);
      return;
    }
    if (step === null || this.working || this.looking) return;
    this.working = true;
    try {
      if (step === 'allow') {
        if (await this.run(() => this.shell.updateAllow())) this.forbidden = false;
      } else if (step === 'load') {
        this.loadBegan = Date.now();
        let going = true;
        // The shell asks Android for the permission before it loads: at first there may be nothing to count.
        void this.watch(() => going);
        const loaded = await this.run(async () => {
          try {
            return await this.shell.updateLoad();
          } finally {
            going = false;
          }
        });
        if (loaded) this.outcome = 'mobile.update.loaded';
      } else if (await this.run(() => this.shell.updateInstall())) {
        this.outcome = 'mobile.update.installed';
      }
    } finally {
      this.working = false;
    }
  }

  /** Follow a load: the shell counts the bytes, the page reads them now and then, as long as it is `going`. */
  private async watch(going: () => boolean): Promise<void> {
    while (going()) {
      const read = await this.shell.updateState().catch(() => null);
      // The end of the load says the step itself; an older answer to this question must not undo it.
      if (read !== null && going()) this.info = read;
      await new Promise((done) => setTimeout(done, this.every));
    }
  }

  async setAuto(on: boolean): Promise<void> {
    await this.run(() => this.shell.updateAuto(on));
  }

  /** The one notice is on the screen: it does not come again. */
  async told(): Promise<void> {
    await this.shell.updateTold().catch(() => undefined);
  }
}
