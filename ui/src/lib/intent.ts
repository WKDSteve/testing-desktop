// An intent for another app of the family (`wkd-intent/1`, appkit `schemas/wkd-intent/1`): what this page hands over
// when a person asks for a task from a finding. The page only makes the document and puts it on the clipboard; the
// target (tasks-desktop, "Paste an intent") checks it as untrusted input, shows its own form, and its engine writes
// after the person confirmed. Nothing here writes into a vault, and nothing is sent anywhere.
import type { Finding } from './model';

/** The most an intent weighs (UTF-8 bytes): the limit of the schema, which every target measures again. */
export const INTENT_MAX_BYTES = 64 * 1024;

/** The classes of data that may leave for another app; a finding of any other class stays where it is. */
const RELEASED = ['public', 'internal'];

/**
 * "Make a task from this finding" (`tasks.new`, mode `form`) as text, or `null` when the finding may not be handed
 * over: its class is not released (the rule of the schema; the engine gives no finding of a private repository in
 * the first place, this is the second lock), or the document would be larger than a target takes.
 */
export function taskIntent(finding: Finding): string | null {
  if (!RELEASED.includes(finding.raw['class'] as string)) return null;
  const text = JSON.stringify(
    {
      schema: 'wkd-intent/1',
      action: 'tasks.new',
      mode: 'form',
      source: { app: 'testing', finding: finding.fp },
      finding: finding.raw,
      target: null,
    },
    null,
    2,
  );
  return new TextEncoder().encode(text).length > INTENT_MAX_BYTES ? null : text;
}
