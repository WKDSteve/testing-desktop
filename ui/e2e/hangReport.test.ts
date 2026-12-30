// The lines about a browser test that ran out of time, without a browser: the steps are those Playwright 1.64 reported
// for a Chrome stopped with SIGSTOP.

import { describe, expect, it } from 'vitest';
import hub from '../playwright.config';
import web from '../playwright.web.config';
import { hangLines, launched, type Attempt, type Step } from './hangReport';

const START = Date.parse('2026-12-27T07:12:22.000Z');
const step = (category: string, title: string, at: number, duration: number, steps: Step[] = []): Step => ({
  category,
  title,
  startTime: new Date(START + at),
  duration,
  steps,
});

/** An attempt with the hooks around `body`; its browser is the one of the test before it. */
const attempt = (body: Step[], close: number, status: Attempt['status'] = 'timedOut'): Attempt => ({
  status,
  retry: 0,
  startTime: new Date(START),
  duration: 60_200,
  steps: [
    step('hook', 'Before Hooks', 10, 100, [step('fixture', 'Fixture "page"', 20, 72, [step('pw:api', 'Create page', 20, 72)])]),
    ...body,
    step('hook', 'After Hooks', 1_200, 60_000, [step('fixture', 'Fixture "context"', 1_210, 60_000, [step('pw:api', 'Close context', 1_210, close)])]),
  ],
});

describe('hangLines', () => {
  it('names the call of the teardown that never came back, after a test that had passed', () => {
    const lines = hangLines('firefox "a recording"', attempt([step('pw:api', 'Navigate', 200, 900)], -1), new Date(START - 11_000));
    expect(lines).toEqual([
      '[hang] firefox "a recording" attempt 1: out of time after 60.2 s',
      '[hang]   no answer to: Close context, asked 1.2 s into the attempt, 12.2 s after the browser was started',
      '[hang]   answered: Create page 0.1 s, Navigate 0.9 s',
    ]);
  });

  it('names a call before the test and one inside it, and leaves the age out when the start of the browser is not known', () => {
    const before = { ...attempt([], 5), steps: [step('hook', 'Before Hooks', 10, 60_000, [step('pw:api', 'Create page', 20, -1)])] };
    expect(hangLines('firefox "x"', before, undefined)[1]).toBe('[hang]   no answer to: Create page, asked 0.0 s into the attempt');
    const inside = hangLines('firefox "x"', attempt([step('pw:api', 'Click', 300, -1)], 5), undefined);
    expect(inside.filter((line) => line.includes('no answer to'))).toEqual(['[hang]   no answer to: Click, asked 0.3 s into the attempt']);
  });

  it('says so when the browser had answered everything', () => {
    expect(hangLines('chrome "x"', attempt([], 5), undefined)[1]).toBe('[hang]   every call to the browser was answered');
  });

  it('says nothing about an attempt that passed or failed in time', () => {
    for (const status of ['passed', 'failed', 'skipped', 'interrupted'] as const) {
      expect(hangLines('chrome "x"', attempt([], -1, status), undefined)).toEqual([]);
    }
  });
});

describe('launched', () => {
  it('finds the start of the browser in the hooks, and nothing in a test that used the one before it', () => {
    expect(launched(attempt([], 5))).toBeUndefined();
    const first = { ...attempt([], 5), steps: [step('hook', 'Before Hooks', 0, 900, [step('fixture', 'Fixture "browser"', 5, 800, [step('pw:api', 'Launch browser', 7, 800)])])] };
    expect(launched(first)).toEqual(new Date(START + 7));
  });
});

describe('the report', () => {
  it('stands beside the list in both setups of the browser tests', () => {
    for (const config of [hub, web]) expect(config.reporter).toEqual([['list'], ['./e2e/hangReport.ts']]);
  });
});
