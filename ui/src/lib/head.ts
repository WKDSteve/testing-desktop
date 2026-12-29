// The fields of the head of a test case besides title and engine (`testing-case/1`, `docs/SHEETS.md` of testing.nvim):
// which engine each belongs to, how the page shows it, and how what is typed becomes its value. An empty field is taken
// out of the file. Whether a value is right is the core's to say; the page only keeps the form (a list of lines, whole
// numbers for a size).

import type { Problem } from './editor';

/** How a field is typed in: one line, an id, several lines (a list of texts), a longer text, a choice, sizes, a host
 * (name and path), the limits of the steps (four numbers in ms), the stand-in programs (`fakes.ts`), a tmux around the
 * terminal, a switch (`true`, or not in the file), a window that is open already (title and program). */
export type HeadInput = 'text' | 'id' | 'lines' | 'longtext' | 'choice' | 'sizes' | 'host' | 'limits' | 'fakes' | 'tmux' | 'flag' | 'attach';

export interface HeadField {
  name: string;
  input: HeadInput;
  /** The engines the field belongs to; `null`: every engine. */
  engines: readonly string[] | null;
  /** The values of a choice. */
  values: readonly string[];
  /** A field few cases have: while it is empty and the core finds nothing at it, it waits in a folded group. */
  rare: boolean;
}

/** The engines whose sizes are pixels (width × height) and that run an app of `.testing.lua`. */
export const PIXEL_ENGINES: readonly string[] = ['browser', 'desktop', 'webview'];
const RPC: readonly string[] = ['rpc'];
const PTY: readonly string[] = ['pty'];
/** The engines whose target is the child editor (`pty`: the rpc child seen through a real terminal); what starts and
 * sets up that child belongs to both, `prompts` and `ui` to rpc alone (`sheet/init.lua` of testing.nvim). */
const CHILD: readonly string[] = ['rpc', 'pty'];
/** Only a page in this machine's Chromium: an extension, the test devices of camera, microphone and screen, a picked
 * folder, a phone over adb (`docs/SHEETS.md` of testing.nvim). */
const BROWSER: readonly string[] = ['browser'];
const DESKTOP: readonly string[] = ['desktop'];

/** The engines of a case while no catalog has been read, in the order the page offers them. */
export const CASE_ENGINES: readonly string[] = ['browser', 'webview', 'desktop', 'rpc', 'pty', 'manual'];

/** The engines a case can have: those the catalog of the engine names, else `CASE_ENGINES`. */
export function caseEngines(catalog: { engines: readonly string[] } | null): readonly string[] {
  return catalog && catalog.engines.length > 0 ? catalog.engines : CASE_ENGINES;
}

const field = (name: string, input: HeadInput, engines: readonly string[] | null, values: readonly string[] = [], rare = false): HeadField => ({
  name,
  input,
  engines,
  values,
  rare,
});
const NONE: readonly string[] = [];

/** The fields in the order the page shows them. */
export const HEAD_FIELDS: readonly HeadField[] = [
  field('app', 'id', [...PIXEL_ENGINES, ...CHILD]),
  // a window that is open already in place of an app; not with an app or sizes, which the core says
  field('attach', 'attach', DESKTOP),
  field('sizes', 'sizes', [...PIXEL_ENGINES, ...CHILD]),
  field('task', 'text', null),
  field('feature', 'id', null),
  field('judge', 'lines', null),
  field('manual', 'lines', null),
  field('notes', 'longtext', null),
  field('minit', 'text', CHILD),
  field('config', 'choice', CHILD, ['user']),
  field('args', 'lines', CHILD),
  field('prompts', 'choice', RPC, ['cancel', 'real']),
  field('ui', 'choice', RPC, ['after-start', 'before-enter']),
  field('fakes', 'fakes', CHILD),
  // the rest in the order of the canonical form
  field('extension', 'text', BROWSER, NONE, true),
  // which browser starts with the extension, by its name in .testing.lua; only with an extension, which the core says
  field('chromium', 'id', BROWSER, NONE, true),
  // the extension's native messaging host, `{ name, path }`: only with an extension, which the core says
  field('native_host', 'host', BROWSER, NONE, true),
  field('media', 'lines', BROWSER, NONE, true),
  // a phone-like touch screen, for the step `tap`; not with a device or an extension, which the core says
  field('touch', 'flag', BROWSER, NONE, true),
  field('pick_dir', 'text', BROWSER, NONE, true),
  field('device', 'choice', BROWSER, ['android'], true),
  // the real clipboard of the machine: the steps copy and clipboard run in every engine that runs steps
  field('clipboard', 'choice', [...PIXEL_ENGINES, ...CHILD], ['real'], true),
  field('limits', 'limits', RPC, NONE, true),
  field('tmux', 'tmux', PTY, NONE, true),
];

/**
 * The fields the page offers for a case of `engine`: those of the engine, and any other the file has already (so that
 * it can be taken out when the engine changed).
 */
export function headFieldsFor(engine: string, doc: Record<string, unknown> | null): HeadField[] {
  return HEAD_FIELDS.filter((f) => f.engines === null || f.engines.includes(engine) || (doc !== null && doc[f.name] !== undefined));
}

/**
 * The fields of `fields` split in those always shown and the rare ones that wait folded: a rare field the file does not
 * have and the core finds nothing at. A field in `kept` stays folded while it is typed in (so that it keeps the focus).
 */
export function splitRare(
  fields: readonly HeadField[],
  doc: Record<string, unknown> | null,
  problems: readonly Problem[],
  kept: ReadonlySet<string> = new Set(),
): { shown: HeadField[]; folded: HeadField[] } {
  const folded = (f: HeadField): boolean => f.rare && (kept.has(f.name) || (doc?.[f.name] === undefined && problemsOfField(problems, f.name).length === 0));
  return { shown: fields.filter((f) => !folded(f)), folded: fields.filter(folded) };
}

/** Whether a field belongs to the engine (one that does not shows only while the file has it). */
export function belongs(f: HeadField, engine: string): boolean {
  return f.engines === null || f.engines.includes(engine);
}

/** The text of a field as typed: a text as it is, a list one item per line, anything else as JSON. */
export function textOf(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return value.join('\n');
  return JSON.stringify(value);
}

/** The value of a typed text: a text, `undefined` when it is empty (the field goes). */
export function textValue(text: string): string | undefined {
  return text.trim() === '' ? undefined : text;
}

/** The value of typed lines: one item per line that is not empty, `undefined` when there is none. */
export function linesValue(text: string): string[] | undefined {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  return lines.length > 0 ? lines : undefined;
}

/** One size as the page shows it: the text of each of its numbers. */
export interface SizeRow {
  rows: string;
  cols: string;
}

/** The sizes of a file as rows of the page; a size that is no `{ rows, cols }` shows what it has. */
export function sizeRows(value: unknown): SizeRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((s) => {
    const o = typeof s === 'object' && s !== null ? (s as Record<string, unknown>) : {};
    const n = (v: unknown): string => (typeof v === 'number' ? String(v) : v === undefined ? '' : JSON.stringify(v));
    return { rows: n(o['rows']), cols: n(o['cols']) };
  });
}

/**
 * The sizes of the rows of the page, or a problem of form: a number that is no whole number from 1 (`null` for each
 * such row). No row at all: `undefined`, the field goes.
 */
export function sizesValue(rows: readonly SizeRow[]): { value: { rows: number; cols: number }[] | undefined; bad: number[] } {
  const bad: number[] = [];
  const value: { rows: number; cols: number }[] = [];
  rows.forEach((r, i) => {
    const whole = (t: string): number | null => (/^\s*\d+\s*$/.test(t) && Number(t) >= 1 ? Number(t) : null);
    const rr = whole(r.rows);
    const cc = whole(r.cols);
    if (rr === null || cc === null) bad.push(i);
    else value.push({ rows: rr, cols: cc });
  });
  return { value: value.length > 0 ? value : undefined, bad };
}

/** The two parts of a host the page types in. */
export type HostPart = 'name' | 'path';
export const HOST_PARTS: readonly HostPart[] = ['name', 'path'];

/** A part of a host (or of `attach`) as typed: a text as it is, anything else as JSON (nothing is hidden). */
export function hostText(value: unknown, part: HostPart | AttachPart): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return '';
  return textOf((value as Record<string, unknown>)[part]);
}

/**
 * The host with `part` typed as `text`: what else it has stays (its `env`); an empty part goes, and with nothing left
 * the field goes.
 */
export function hostValue(value: unknown, part: HostPart | AttachPart, text: string): Record<string, unknown> | undefined {
  const { [part]: _, ...rest } = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const next = text === '' ? rest : { ...rest, [part]: text };
  return Object.keys(next).length > 0 ? next : undefined;
}

/** What the core says of a host, at the part it names (`native_host.name`) or at the whole (`native_host`, its `env`). */
export function hostProblems(problems: readonly Problem[], name: string): Record<HostPart | 'whole', Problem[]> {
  return partProblems(problems, name, HOST_PARTS);
}

/** A window that is open already (`attach` of a desktop case): a part of its title, the file name of its program. */
export type AttachPart = 'title' | 'program';
export const ATTACH_PARTS: readonly AttachPart[] = ['title', 'program'];

/** The limits of the steps of a case (`limits` of `testing-case/1`, in ms). */
export type LimitPart = 'wait' | 'lua' | 'settle' | 'expect';
export const LIMIT_PARTS: readonly LimitPart[] = ['wait', 'lua', 'settle', 'expect'];

/**
 * The limits with `part` typed as `text`: what else they have stays; a whole number becomes a number, any other text
 * stays as typed (the core says what is wrong), an empty one goes, and with nothing left the field goes.
 */
export function limitValue(value: unknown, part: LimitPart, text: string): Record<string, unknown> | undefined {
  const { [part]: _, ...rest } = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const next = text.trim() === '' ? rest : { ...rest, [part]: /^\s*\d+\s*$/.test(text) ? Number(text) : text };
  return Object.keys(next).length > 0 ? next : undefined;
}

/** How the terminal of a pty case runs: no tmux, one with `allow-passthrough` off (its default) or on; `other`: the file
 * has something else there, which the core marks. */
export type TmuxChoice = '' | 'off' | 'on' | 'other';

export function tmuxChoice(value: unknown): TmuxChoice {
  if (value === undefined) return '';
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'other';
  const { allow_passthrough: pass, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return 'other';
  return pass === undefined || pass === false ? 'off' : pass === true ? 'on' : 'other';
}

export function tmuxValue(choice: string): { allow_passthrough: boolean } | undefined {
  return choice === 'on' || choice === 'off' ? { allow_passthrough: choice === 'on' } : undefined;
}

/** What a switch shows: not in the file, on, off (written out, the same as not in the file), or `other`: something else
 * is there, which the core marks. */
export type FlagChoice = '' | 'on' | 'off' | 'other';

export function flagChoice(value: unknown): FlagChoice {
  return value === undefined ? '' : value === true ? 'on' : value === false ? 'off' : 'other';
}

export function flagValue(choice: string): true | undefined {
  return choice === 'on' ? true : undefined;
}

/** What the core says of a field of several parts: at each part (`<name>.<part>`), and at the rest as `whole`. */
export function partProblems<P extends string>(problems: readonly Problem[], name: string, parts: readonly P[]): Record<P | 'whole', Problem[]> {
  const all = problemsOfField(problems, name);
  const out = {} as Record<P | 'whole', Problem[]>;
  for (const part of parts) out[part as P | 'whole'] = all.filter((p) => p.at === `${name}.${part}`);
  out['whole'] = all.filter((p) => !parts.some((part) => p.at === `${name}.${part}`));
  return out;
}

/** What the core says of a field of the head: a problem without a step at the field or below it (`sizes[1].rows`). */
export function problemsOfField(problems: readonly Problem[], name: string): Problem[] {
  return problems.filter((p) => p.step === null && (p.field === name || p.at === name || p.at.startsWith(`${name}[`) || p.at.startsWith(`${name}.`)));
}
