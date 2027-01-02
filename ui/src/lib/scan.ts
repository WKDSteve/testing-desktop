// A scan of a page or a window: its accessibility tree as data, each element with the target a step takes to find
// it. The editor makes targets of a module from it. The document is testing.nvim's `testing sheets scan`
// (`testing-scan/1`, schemas/testing-scan/1 of testing.nvim), asked of the hub (`cases/scan`) or read from a file.
//
//   { "schema": "testing-scan/1", "engine": "browser", "app": null, "url": "http://localhost:5173/",
//     "size": { "cols": 1280, "rows": 800 }, "scanned_at": "2026-12-07T10:00:00Z",
//     "elements": [ { "id": 1, "parent": null, "depth": 0, "role": "main", "name": "", "testid": null, "target": null,
//                     "unique": false, "matches": 0, "suggested": null },
//                   { "id": 2, "parent": 1, "depth": 1, "role": "button", "name": "Save", "testid": "save",
//                     "target": { "role": "button", "name": "Save" }, "unique": true, "matches": 1, "suggested": "save" } ],
//     "problems": [] }

import { isId } from './editor';

/** The schema word of a scan the editor reads. */
export const SCAN_SCHEMA = 'testing-scan/1';

/** The engines a scan can be of: those of a module. */
const ENGINES: readonly string[] = ['browser', 'webview', 'desktop'];

/** The most elements a scan may have: a page larger than that is no page a person picks from by hand. */
export const MAX_ELEMENTS = 5000;

/** One element of the tree, in document order. */
export interface ScanElement {
  /** Its place in the document (0, 1, …): unique and stable for one scan. */
  index: number;
  /** 0 for a root; a child is one deeper than its parent. */
  depth: number;
  role: string;
  /** The accessible name; empty when it has none. */
  name: string;
  /** Its own text when it has no name, or `null`. */
  text: string | null;
  /** `data-testid` (browser) or the automation id (desktop), or `null`. */
  testid: string | null;
  /** The best target a step takes for it (`{ role, name }`, a CSS selector, `{ text }`), or `null` when it has none. */
  target: string | Record<string, string> | null;
  /** Does the target find this element alone? Only such an element can be picked. */
  unique: boolean;
  /** How many elements the target finds (0 without a target). */
  matches: number;
  /** The engine's suggestion for the name of the target, or `null`. */
  suggested: string | null;
  /** The target is a CSS path to the element's place in the page: a changed layout breaks it. */
  fragile: boolean;
  /** Inside iframes: the selectors of the `frame` steps that lead there, outermost first; the target holds only there. */
  frames: string[];
}

export interface Scan {
  engine: string;
  /** What was scanned, for a person: the address of the page, else the app of the window. */
  source: string;
  elements: ScanElement[];
  /** What the engine says went wrong in parts of the scan (the scan itself is there). */
  problems: string[];
  /** The place (`index`) of the element the person pointed at in the window, or `null`. */
  picked: number | null;
  /** How the pointing ended: an element taken, left with a right click, the time was over; `null` without pointing. */
  pickEnd: 'taken' | 'left' | 'timeout' | null;
}

/** A window of a running program (`testing-windows/1`, `cases/windows` of the hub). */
export interface RunningWindow {
  /** What the scan takes; good as long as the window is open. */
  id: string;
  title: string;
  /** The file name of the program, or empty. */
  program: string;
  /** It cannot be read until it is shown again. */
  minimized: boolean;
}

/** The windows in an answer of the hub, in its order (the front one first); an entry that is none is left out. */
export function windowsFrom(answer: unknown): RunningWindow[] {
  const list = isObject(answer) ? answer['windows'] : null;
  if (!Array.isArray(list)) return [];
  const ids = new Set<string>();
  return list.flatMap((w): RunningWindow[] => {
    if (!isObject(w) || typeof w['id'] !== 'string' || typeof w['title'] !== 'string' || ids.has(w['id'])) return [];
    ids.add(w['id']);
    return [{ id: w['id'], title: w['title'], program: typeof w['program'] === 'string' ? w['program'] : '', minimized: w['minimized'] === true }];
  });
}

/** A scan, or why a document is none (an English sentence for the page to show as it is). */
export type ScanRead = { scan: Scan } | { problem: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A target as a step takes it: a non-empty string, or an object of non-empty strings. */
function targetOf(v: unknown): string | Record<string, string> | null {
  if (typeof v === 'string') return v.trim() === '' ? null : v;
  if (!isObject(v)) return null;
  const entries = Object.entries(v);
  if (entries.length === 0 || !entries.every(([, x]) => typeof x === 'string' && x !== '')) return null;
  return Object.fromEntries(entries) as Record<string, string>;
}

/** The way into a frame: a list of selectors. A list with anything else in it is none a step could take. */
function framesOf(v: unknown): string[] {
  return Array.isArray(v) && v.every((s): s is string => typeof s === 'string' && s !== '') ? v : [];
}

/** The steps a case needs around a step on a target inside these frames, written as they stand in a case file. */
export function frameSteps(frames: readonly string[]): { before: string; after: string } {
  return { before: frames.map((frame) => JSON.stringify({ frame })).join(', '), after: JSON.stringify({ frame: false }) };
}

/** A problem of the engine as a line: a string, or an object with a `message`. */
function problemOf(v: unknown): string | null {
  if (typeof v === 'string') return v;
  return isObject(v) && typeof v['message'] === 'string' ? v['message'] : null;
}

/** Read the text of a scan file. */
export function scanFrom(text: string): ScanRead {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { problem: 'The file is no JSON.' };
  }
  if (!isObject(doc) || doc['schema'] !== SCAN_SCHEMA) return { problem: `The file is no scan (schema ${SCAN_SCHEMA}).` };
  const engine = doc['engine'];
  if (typeof engine !== 'string' || !ENGINES.includes(engine)) return { problem: 'The scan names no engine of a module.' };
  const list = doc['elements'];
  if (!Array.isArray(list)) return { problem: 'The scan has no elements.' };
  if (list.length > MAX_ELEMENTS) return { problem: `The scan has more than ${MAX_ELEMENTS} elements.` };
  const elements: ScanElement[] = [];
  // the ids of the ancestors of the next element, by depth
  const path: unknown[] = [];
  const ids = new Set<unknown>();
  let picked: number | null = null;
  for (const [index, e] of list.entries()) {
    const bad = { problem: `Element ${index + 1} of the scan is no element of a tree.` };
    if (!isObject(e)) return bad;
    const { depth, id, parent } = e;
    // in document order: an element is at most one deeper than the one before it, and its parent is the nearest
    // element before it one less deep
    if (typeof depth !== 'number' || !Number.isInteger(depth) || depth < 0 || depth > path.length) return bad;
    if ((typeof id !== 'number' && typeof id !== 'string') || ids.has(id)) return bad;
    if ((depth === 0 ? null : path[depth - 1]) !== (parent ?? null)) return bad;
    ids.add(id);
    if (doc['picked'] === id) picked = index;
    path.length = depth;
    path.push(id);
    const text = (k: string): string | null => (typeof e[k] === 'string' ? (e[k] as string) : null);
    const target = targetOf(e['target']);
    const matches = e['matches'];
    elements.push({
      index,
      depth,
      role: text('role') ?? '',
      name: text('name') ?? '',
      text: text('text') || null,
      testid: text('testid') || null,
      target,
      unique: target !== null && e['unique'] === true,
      matches: typeof matches === 'number' && Number.isInteger(matches) && matches >= 0 ? matches : 0,
      suggested: text('suggested') || null,
      fragile: target !== null && e['fragile'] === true,
      frames: framesOf(e['frames']),
    });
  }
  const problems = Array.isArray(doc['problems']) ? doc['problems'].map(problemOf).filter((p) => p !== null) : [];
  const url = typeof doc['url'] === 'string' ? doc['url'] : '';
  const app = typeof doc['app'] === 'string' ? doc['app'] : '';
  const end = doc['pick_end'];
  const pickEnd = end === 'taken' || end === 'left' || end === 'timeout' ? end : null;
  return { scan: { engine, source: url || app, elements, problems, picked, pickEnd } };
}

/** Can the element be picked: a target that finds it alone. */
export function pickable(e: ScanElement): boolean {
  return e.target !== null && e.unique;
}

/**
 * The elements shown for a filter: those whose role, name, text or test id holds the words (case ignored), with their
 * ancestors, so that each stays in its place in the tree. All of them for an empty filter.
 */
export function shownElements(elements: readonly ScanElement[], filter: string): ScanElement[] {
  const words = filter.toLowerCase().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return [...elements];
  const keep = new Set<number>();
  // the ancestors of the next element: the nearest one less deep before it, and so on
  const path: ScanElement[] = [];
  for (const e of elements) {
    path.length = e.depth;
    const hay = `${e.role} ${e.name} ${e.text ?? ''} ${e.testid ?? ''}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) {
      for (const a of path) keep.add(a.index);
      keep.add(e.index);
    }
    path.push(e);
  }
  return elements.filter((e) => keep.has(e.index));
}

/** A name of a target for an element: the engine's suggestion, else from its test id, its name, its role; unlike any of `taken`. */
export function suggestName(e: ScanElement, taken: ReadonlySet<string>): string {
  const plain = (s: string): string =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '-')
      .replace(/^[^a-z0-9]+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '');
  const own = e.suggested !== null && isId(e.suggested) ? [e.suggested] : [];
  const base = [...own, ...[e.testid ?? '', e.name, e.text ?? '', e.role].map(plain)].find((s) => isId(s)) ?? 'target';
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** What is wrong with the names of the picked elements, by index: not a name, taken by the module, twice. */
export function pickProblems(picks: ReadonlyMap<number, string>, existing: ReadonlySet<string>): Map<number, 'bad_name' | 'taken' | 'twice'> {
  const out = new Map<number, 'bad_name' | 'taken' | 'twice'>();
  const seen = new Map<string, number>();
  for (const [index, name] of picks) {
    if (!isId(name)) out.set(index, 'bad_name');
    else if (existing.has(name)) out.set(index, 'taken');
    else if (seen.has(name)) out.set(index, 'twice');
    seen.set(name, index);
  }
  return out;
}

/** The targets of a module with the picked elements added: each picked name with the target of its element. */
export function withPicked(targets: readonly [string, unknown][], elements: readonly ScanElement[], picks: ReadonlyMap<number, string>): [string, unknown][] {
  const byIndex = new Map(elements.map((e) => [e.index, e]));
  const added: [string, unknown][] = [];
  for (const [index, name] of picks) {
    const e = byIndex.get(index);
    if (e && pickable(e)) added.push([name, e.target]);
  }
  return [...targets, ...added];
}
