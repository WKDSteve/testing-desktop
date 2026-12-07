import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { removeTree } from 'appkit-web/e2e-node';
import { failAfterCleanup, tempFile } from './cleanup';
import { sessionToken, startHub, type Running } from './hub';
import { ensureE2ePort } from './port';
import { normalPriority } from './priority';

// One file for one run: the workers inherit the variable from here.
process.env['TESTING_DESKTOP_E2E_STATE'] ??= tempFile(`e2e-state-${process.pid}.json`);
export const STATE = process.env['TESTING_DESKTOP_E2E_STATE'];

// The metrics file of whoever runs the tests stands in as a file of the run (the workers inherit it): every run of the
// tests and of their hub counts in a file of the tests' own (e2e/hub.ts `metricsOf`), so after the run this one is
// still not there. A run that counted here would have counted in the person's file, which their hub shows the cost of.
process.env['TESTING_DESKTOP_E2E_PERSON_METRICS'] ??= tempFile(`e2e-person-metrics-${process.pid}.jsonl`);
const PERSON_METRICS = process.env['TESTING_DESKTOP_E2E_PERSON_METRICS'];
process.env['TESTING_METRICS_FILE'] = PERSON_METRICS;

/** The stand-in for the person's metrics file is untouched; else it goes, and the run fails with what it held. */
export function personMetricsUntouched(file: string): void {
  if (!existsSync(file)) return;
  const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '');
  rmSync(file, { force: true });
  throw new Error(`the tests counted ${lines.length} runs in the metrics file of the person (TESTING_METRICS_FILE): ${lines.slice(0, 3).join(' | ')}`);
}

let running: (Running & { root: string }) | null = null;

/** The end of a run: the hub and its folder, then the state file. Both are tried; the first error is thrown. */
export async function teardown(hub: Running | null, state: string): Promise<void> {
  let first: unknown;
  try {
    await hub?.stop();
  } catch (error) {
    first = error;
  }
  try {
    await removeTree(state);
  } catch (error) {
    first ??= error;
  }
  try {
    personMetricsUntouched(PERSON_METRICS);
  } catch (error) {
    first ??= error;
  }
  if (first !== undefined) throw first;
}

export default async function setup(): Promise<() => Promise<void>> {
  try {
    // A free port for this run, before the hub starts: the workers are started after the setup and inherit it.
    await ensureE2ePort(process.env);
    // Normal priority before the hub starts: the hub and every engine it starts inherit it (e2e/priority.ts).
    normalPriority();
    running = await startHub();
    const token = await sessionToken(running.config);
    writeFileSync(STATE, JSON.stringify({ config: running.config, token, root: running.root, hub: running.child.pid }));
  } catch (error) {
    // Playwright runs no teardown when the setup fails: what was made so far goes here (or the error says it stayed).
    const made = running;
    running = null;
    return failAfterCleanup(error, () => teardown(made, STATE));
  }
  return () => teardown(running, STATE);
}
