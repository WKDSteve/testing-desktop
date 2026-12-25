// A list of runs that is read page by page (`machines/runs` of the hub): of one machine, of one repository over all of
// them, or of one day. An answer to an older question never counts, and what was read stays when a later page fails.

import { runsFrom, type MachineRun, type RunsPage } from './machineHistory';
import type { RunsAsked } from './source';

export class RunList {
  /** What the list shows; `null` before the first question. */
  asked = $state<RunsAsked | null>(null);
  runs = $state<MachineRun[]>([]);
  next = $state<string | null>(null);
  /** The hub's word for the last read; `null` until there was one. */
  status = $state<RunsPage['status'] | null>(null);
  busy = $state(false);
  failure = $state<string | null>(null);
  private abort: AbortController | null = null;

  constructor(
    private readonly read: (ask: RunsAsked, signal: AbortSignal) => Promise<unknown>,
    private readonly say: (error: unknown) => string,
  ) {}

  /** A new question: the list of before goes at once, it answered another one. */
  ask(asked: RunsAsked): Promise<void> {
    this.asked = asked;
    this.runs = [];
    this.next = null;
    this.status = null;
    return this.load(asked);
  }

  /** The next page, below the ones there are. */
  more(): Promise<void> {
    if (this.asked === null || this.next === null || this.busy) return Promise.resolve();
    return this.load({ ...this.asked, cursor: this.next });
  }

  stop(): void {
    this.abort?.abort();
    this.abort = null;
    this.busy = false;
  }

  private async load(ask: RunsAsked): Promise<void> {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    this.busy = true;
    this.failure = null;
    try {
      const page = runsFrom(await this.read(ask, abort.signal));
      if (abort.signal.aborted) return;
      this.status = page.status;
      if (page.status === 'ok') {
        this.runs = [...this.runs, ...page.runs];
        this.next = page.next;
      }
    } catch (error) {
      if (!abort.signal.aborted) this.failure = this.say(error);
    } finally {
      if (this.abort === abort) {
        this.busy = false;
        this.abort = null;
      }
    }
  }
}
