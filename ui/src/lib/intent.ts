// An intent for another app of the family (`wkd-intent/1`, appkit `schemas/wkd-intent/1`): what this page hands over
// when a person asks for a task from a finding, shortened and scrubbed. The page only makes the document and puts it on the clipboard; the
// target (tasks-desktop, "Paste an intent") checks it as untrusted input, shows its own form, and its engine writes
// after the person confirmed. Nothing here writes into a vault, and nothing is sent anywhere.
import type { Finding } from './model';

/** The most an intent weighs (UTF-8 bytes): the limit of the schema, which every target measures again. */
export const INTENT_MAX_BYTES = 64 * 1024;

/** The classes of data that may leave for another app; a finding of any other class stays where it is. */
const RELEASED = ['public', 'internal'];

/** The most characters of an excerpt that are handed over; the rest is cut and marked. */
export const EXCERPT_MAX = 2000;

// A variable of the environment whose name says it holds a secret, with its value: `NAME=value`, `NAME: "value"`.
const SECRET_VALUE = /\b([A-Z][A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|KEY|AUTH|CREDENTIAL)[A-Z0-9_]*)(\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/g;
// A token by its shape, wherever it stands: of GitHub, of an API (`sk-`), of AWS, and what follows `Bearer`.
const TOKEN_SHAPE = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})\b/g;
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/g;
// The name and password in an address (`https://name:word@host`, also a token alone before the `@`): what stands
// between `://` and the last `@` before the first `/` (a password may hold an `@` itself). Not past a `/`, a space
// or a quote, so a path with an `@` stays.
const URL_LOGIN = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/"'<>]+@/gi;
// The folder of a person: `C:\Users\name`, `/home/name`, `/Users/name`.
const HOME_WINDOWS = /\b[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'<>|:*?]+/g;
const HOME_UNIX = /(^|[^A-Za-z0-9_.~/-])\/(?:home|Users)\/[^/\s"']+/g;

/**
 * A text of a finding without what must not travel: the folder of a person becomes `~`, the value of a variable
 * whose name says secret and a token by its shape become a placeholder. The engine redacts already, against the
 * real secrets of the machine (testing.nvim `testing.export`); this is the second lock, by the look of the text alone.
 */
export function scrubbed(text: string): string {
  return text
    .replace(SECRET_VALUE, '$1$2<redacted>')
    .replace(TOKEN_SHAPE, '<token>')
    .replace(BEARER, '$1<token>')
    .replace(URL_LOGIN, '$1<login>@')
    .replace(HOME_WINDOWS, '~')
    .replace(HOME_UNIX, '$1~');
}

/** Every text in `value` scrubbed, the names of the fields left as they are. */
function scrubbedAll(value: unknown): unknown {
  if (typeof value === 'string') return scrubbed(value);
  if (Array.isArray(value)) return value.map(scrubbedAll);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubbedAll(v)]));
  return value;
}

/** The finding as it is handed over: scrubbed, its excerpt cut to `EXCERPT_MAX` characters. */
function handedOver(raw: Record<string, unknown>): Record<string, unknown> {
  const doc = scrubbedAll(raw) as Record<string, unknown>;
  const excerpt = doc['excerpt'];
  if (typeof excerpt === 'string') {
    const chars = Array.from(excerpt);
    if (chars.length > EXCERPT_MAX) doc['excerpt'] = `${chars.slice(0, EXCERPT_MAX).join('')}\n… (cut)`;
  }
  return doc;
}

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
      finding: handedOver(finding.raw),
      target: null,
    },
    null,
    2,
  );
  return new TextEncoder().encode(text).length > INTENT_MAX_BYTES ? null : text;
}
