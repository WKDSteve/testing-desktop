// What a browser test that ran out of time waited for, said in the log of the run.
//
// Playwright's Firefox stands still now and then on the self-hosted runner, and a second try that passes makes the run
// green. The log says what the first one waited for, also when its trace is gone (14 days). A hook of the test cannot
// tell: of the hangs seen most stood where no hook runs any more or yet (`browserContext.close` after a test that had
// passed, `newPage` before one). Playwright's reporter hears of every attempt with all its steps, so the call that never
// came back is named here, with the age of the browser it was put to.

import type { FullConfig, Reporter, Suite, TestCase, TestResult, TestStep } from '@playwright/test/reporter';

/** Playwright's duration of a step that never ended. */
const NEVER = -1;
/** How Playwright names the step that starts the browser of a worker. */
const LAUNCH = 'Launch browser';

/** What of a step is read here: Playwright's `TestStep`. */
export interface Step extends Pick<TestStep, 'category' | 'title' | 'startTime' | 'duration'> {
  steps: Step[];
}

/** What of an attempt is read here: Playwright's `TestResult`. */
export interface Attempt extends Pick<TestResult, 'status' | 'retry' | 'startTime' | 'duration'> {
  steps: Step[];
}

/** The calls to the browser among the steps, in the order they were made. */
function calls(steps: readonly Step[]): Step[] {
  return steps.flatMap((step) => (step.category === 'pw:api' ? [step] : calls(step.steps)));
}

/** When the attempt started a browser; `undefined`: it used the one of the test before it. */
export function launched(attempt: Attempt): Date | undefined {
  return calls(attempt.steps).findLast((step) => step.title === LAUNCH)?.startTime;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/**
 * The lines about an attempt that ran out of time, none for any other. `browser` is when its browser was started, if
 * that is known. A call without an answer is not yet a browser that froze: a click waits for its button in the same way.
 */
export function hangLines(name: string, attempt: Attempt, browser: Date | undefined): string[] {
  if (attempt.status !== 'timedOut') return [];
  const made = calls(attempt.steps);
  const at = (step: Step): string => {
    const age = browser === undefined ? '' : `, ${seconds(step.startTime.getTime() - browser.getTime())} after the browser was started`;
    return `${step.title}, asked ${seconds(step.startTime.getTime() - attempt.startTime.getTime())} into the attempt${age}`;
  };
  const open = made.filter((step) => step.duration === NEVER);
  const done = made.filter((step) => step.duration !== NEVER).map((step) => `${step.title} ${seconds(step.duration)}`);
  return [
    `[hang] ${name} attempt ${attempt.retry + 1}: out of time after ${seconds(attempt.duration)}`,
    ...(open.length > 0 ? open.map((step) => `[hang]   no answer to: ${at(step)}`) : ['[hang]   every call to the browser was answered']),
    `[hang]   answered: ${done.join(', ') || '(nothing)'}`,
  ];
}

/** Playwright's reporter over `hangLines`; it stands beside `list`, which says the rest. */
export default class HangReport implements Reporter {
  /** When the browser of a worker was started: the tests of one worker share it. */
  private readonly browsers = new Map<number, Date>();

  onBegin(_config: FullConfig, _suite: Suite): void {
    this.browsers.clear();
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const start = launched(result);
    if (start !== undefined) this.browsers.set(result.workerIndex, start);
    // The tests of the hub have one project, without a name.
    const name = [test.parent.project()?.name, `"${test.title}"`].filter(Boolean).join(' ');
    for (const line of hangLines(name, result, this.browsers.get(result.workerIndex))) console.log(line);
  }

  printsToStdio(): boolean {
    return false;
  }
}
