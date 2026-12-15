// The log of the hub of the browser tests: what the hub and the kit write to stderr (a child that was ended, an engine
// that could not answer) goes into a file in the hub's folder in the temp dir. That folder is removed when the run
// ends, red or green; so a test that fails takes the log into its own results (an attachment, kept with the trace
// under test-results/ and named in the report), where the cause of a failure under load can still be read.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The file of the log in the folder of the hub (`root` of `startHub`). */
export const hubLog = (root: string): string => join(root, 'hub.log');

/** What of a test's info is needed here: Playwright's `TestInfo`. */
export interface Outcome {
  status?: string;
  expectedStatus: string;
  attach(name: string, options: { body: string; contentType: string }): Promise<void>;
}

/** What stands in the attached log for a secret of the hub. */
export const HIDDEN = '<secret of the test hub>';

/**
 * After a test: when it did not end as expected and the hub has a log, the log is attached to the test (Playwright
 * writes it into the test's output folder). The results are uploaded by the CI of a public repository: the secrets of
 * the hub (its session token) are taken out first, should a line ever name one; the hub itself prints none (its start
 * names only its origin). Whether it was attached.
 */
export async function keepHubLog(info: Outcome, root: string | null, secrets: readonly string[] = []): Promise<boolean> {
  if (info.status === info.expectedStatus || root === null) return false;
  const path = hubLog(root);
  if (!existsSync(path)) return false;
  let body = readFileSync(path, 'utf8');
  for (const secret of secrets) if (secret !== '') body = body.split(secret).join(HIDDEN);
  await info.attach('hub-log', { body, contentType: 'text/plain' });
  return true;
}
