// A scan of a page or a window: its accessibility tree as data, each element with the target a step takes to find
// it. The editor makes targets of a module from it. The engine does not write it yet
// (testing.nvim/testing-sheets-scan-accessibility-baum-einer-seite-oder); until it does, the document is a stand-in
// of that shape, read from a file, and follows the engine's schema once that is settled.
//
//   { "schema": "testing-scan/1", "engine": "browser", "source": "http://localhost:5173/",
//     "elements": [ { "depth": 0, "role": "main", "name": "", "target": null },
//                   { "depth": 1, "role": "button", "name": "Sign in", "testid": "submit",
//                     "target": { "role": "button", "name": "Sign in" } },
//                   { "depth": 1, "role": "link", "name": "More", "target": null, "ambiguous": "two links named More" } ] }

import { isId } from './editor';

/** The schema word of a scan the editor reads. */
export const SCAN_SCHEMA = 'testing-scan/1';

/** The engines a scan can be of: those of a module. */
const ENGINES: readonly string[] = ['browser', 'webview', 'desktop'];

/** The most elements a scan may have: a page larger than that is no page a person picks from by hand. */
export const MAX_ELEMENTS = 5000;

/** One element of the tree, in document order. */
export interface ScanElement {
  /** Its place in the document: the index of the element (unique, stable for one scan). */
  index: number;
  /** 0 for a root; a child is one deeper than its parent, which is the nearest element before it one less deep. */
  depth: number;
  role: string;
  /** The accessible name; empty when it has none. */
  name: string;
  /** `data-testid` (browser) or the automation id (desktop), or `null`. */
  testid: string | null;
  /** How a step finds exactly this element (a CSS selector, `{ role, name }`, `{ text }`), or `null` when none does. */
  target: string | Record<string, string> | null;
  /** Why no target finds it alone (two alike), or `null`. */
  ambiguous: string | null;
}

export interface Scan {
  engine: string;
  /** What was scanned: the address of the page or the app of the window. */
  source: string;
  elements: ScanElement[];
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
  let previous = -1;
  for (const [index, e] of list.entries()) {
    const depth = isObject(e) ? e['depth'] : null;
    // a tree in document order: an element is at most one deeper than the one before it
    if (!isObject(e) || typeof depth !== 'number' || !Number.isInteger(depth) || depth < 0 || depth > previous + 1) {
      return { problem: `Element ${index + 1} of the scan is no element of a tree.` };
    }
    previous = depth;
    const text = (k: string): string | null => (typeof e[k] === 'string' ? (e[k] as string) : null);
    elements.push({
      index,
      depth,
      role: text('role') ?? '',
      name: text('name') ?? '',
      testid: text('testid') || null,
      target: targetOf(e['target']),
      ambiguous: text('ambiguous') || null,
    });
  }
  return { scan: { engine, source: typeof doc['source'] === 'string' ? doc['source'] : '', elements } };
}

/**
 * The elements shown for a filter: those whose role, name or test id holds the words (case ignored), with their
 * ancestors, so that each stays in its place in the tree. All of them for an empty filter.
 */
export function shownElements(elements: readonly ScanElement[], filter: string): ScanElement[] {
  const words = filter.toLowerCase().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return [...elements];
  const keep = new Set<number>();
  // the ancestors of the element at i: the nearest one less deep before it, and so on
  const path: ScanElement[] = [];
  for (const e of elements) {
    path.length = e.depth;
    const hay = `${e.role} ${e.name} ${e.testid ?? ''}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) {
      for (const a of path) keep.add(a.index);
      keep.add(e.index);
    }
    path.push(e);
  }
  return elements.filter((e) => keep.has(e.index));
}

/** A name of a target for an element: from its test id, else its name, else its role, unlike any of `taken`. */
export function suggestName(e: ScanElement, taken: ReadonlySet<string>): string {
  const plain = (s: string): string =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '-')
      .replace(/^[^a-z0-9]+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '');
  const base = [e.testid ?? '', e.name, e.role].map(plain).find((s) => isId(s)) ?? 'target';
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
    const target = byIndex.get(index)?.target;
    if (target != null) added.push([name, target]);
  }
  return [...targets, ...added];
}
