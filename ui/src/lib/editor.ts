// The test cases of a repository for the editor (`testing-case/1`, `TESTS/cases`): the answers of the hub read into
// what the page shows, and the tree of the left column. Nothing here checks a case: the core of the hub does
// (`cases/check`, `cases/file`), the page only shows what it says. No DOM, no hub: the unit tests run it as it is.

export type FileKind = 'case' | 'module' | 'list';

export const KINDS: readonly FileKind[] = ['case', 'module', 'list'];

/** One file of the folder, as the list of the hub names it. */
export interface FileRow {
  file: string;
  kind: FileKind | null;
  id: string | null;
  title: string | null;
  engine: string | null;
  problems: number;
  /** Why the file is no file of the schema (it cannot be opened in the editor); `null` for one that is. */
  refused: string | null;
  /**
   * Whether the file differs from the last commit (changed or new, not committed yet), as the engine says it
   * (`cases/changed`, asked after the files); `null` while it has not said (an engine without the call, or one busy
   * with another question: the tree then marks nothing).
   */
  changed: boolean | null;
}

/** The names of an answer of `cases/changed`; `null` when the engine could not tell. */
export function changedFrom(v: unknown): Set<string> | null {
  const files = isObject(v) ? v['files'] : null;
  if (!Array.isArray(files)) return null;
  return new Set(files.filter((f): f is string => typeof f === 'string'));
}

/** How a case ended: as the engine's documents of a run say it. */
export type LastStatus = 'pass' | 'fail' | 'skip';

/**
 * The last result of a test case that `testing sheets run` ran (a list, a sheet, all of them), as the engine keeps it
 * in its state folder: it outlives the run and a restart of the hub (`cases/changed`, field `results`).
 */
export interface LastResult {
  /** The file below `TESTS/cases`, with `/`. */
  file: string;
  id: string;
  status: LastStatus;
  /** When the case ran (UTC), as the engine stamps it (testing.nvim@d7ece03: the time of the case, not of the run). */
  ts: string;
  /** The first failure line, or why it did not run; `null` on a pass. */
  message: string | null;
  durationMs: number;
}

const LAST_STATUSES: readonly string[] = ['pass', 'fail', 'skip'];

/**
 * The last results of an answer of `cases/changed`; `null` when the engine did not say (an engine before them, or
 * one that could not answer): the page then says nothing of past runs, rather than "never ran". An entry that is not
 * of the contract is left out.
 */
export function resultsFrom(v: unknown): LastResult[] | null {
  const results = isObject(v) ? v['results'] : null;
  if (!Array.isArray(results)) return null;
  const out: LastResult[] = [];
  for (const r of results) {
    if (!isObject(r)) continue;
    const file = text(r['file']);
    const id = text(r['id']);
    const status = text(r['status']);
    const ts = text(r['ts']);
    const duration = r['duration_ms'];
    if (file === null || id === null || ts === null || status === null || !LAST_STATUSES.includes(status)) continue;
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0) continue;
    out.push({ file, id, status: status as LastStatus, ts, message: text(r['message']), durationMs: duration });
  }
  return out;
}

/** A functionality of the catalog of the repository (`TESTS/sheets/features.lua`), which a case can name. */
export interface Feature {
  id: string;
  title: string;
}

/** The feature catalog of an answer of `cases/changed`, in its order; `null`: the repository has none (or none is known). */
export function featuresFrom(v: unknown): Feature[] | null {
  const features = isObject(v) ? v['features'] : null;
  if (!Array.isArray(features)) return null;
  const out: Feature[] = [];
  for (const f of features) {
    const id = isObject(f) ? text(f['id']) : null;
    if (isObject(f) && id !== null) out.push({ id, title: text(f['title']) ?? '' });
  }
  return out;
}

/** The rows with `changed` from what the engine said; without its word, `null`. */
export function withChanged(rows: FileRow[], changed: Set<string> | null): FileRow[] {
  return rows.map((r) => ({ ...r, changed: changed === null ? null : changed.has(r.file) }));
}

/** One problem of a file: the step (from 1) and the field, where testing.nvim names them, and what is wrong. */
export interface Problem {
  step: number | null;
  field: string | null;
  at: string;
  message: string;
}

/** One file as read: its document (`null` when it is no file of the schema), its problems and its digest. */
export interface Loaded {
  file: string;
  digest: string | null;
  doc: Record<string, unknown> | null;
  refused: Problem | null;
  problems: Problem[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Letters, digits, `_`, `-`, `.`, not starting with a mark: the id of a case, a module or a list. */
export function isId(s: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s);
}

/** The file of a kind and an id: `<id>.case.json`. */
export function fileName(kind: FileKind, id: string): string {
  return `${id}.${kind}.json`;
}

/** The kind and the id a file name says, or `null`. */
export function kindOf(file: string): { kind: FileKind; id: string } | null {
  for (const kind of KINDS) {
    const suffix = `.${kind}.json`;
    if (file.endsWith(suffix)) {
      const id = file.slice(0, -suffix.length);
      if (isId(id)) return { kind, id };
    }
  }
  return null;
}

/** The rows of `GET cases`; what is not a row is left out. */
export function rowsFrom(doc: unknown): FileRow[] {
  const files = isObject(doc) && Array.isArray(doc['files']) ? doc['files'] : [];
  const out: FileRow[] = [];
  for (const f of files) {
    if (!isObject(f)) continue;
    const file = text(f['file']);
    if (file === null || kindOf(file) === null) continue;
    const kind = text(f['kind']);
    out.push({
      file,
      kind: kind === 'case' || kind === 'module' || kind === 'list' ? kind : null,
      id: text(f['id']),
      title: text(f['title']),
      engine: text(f['engine']),
      problems: typeof f['problems'] === 'number' ? f['problems'] : 0,
      refused: text(f['refused']),
      changed: null,
    });
  }
  return out;
}

export function problemFrom(v: unknown): Problem | null {
  if (!isObject(v)) return null;
  const message = text(v['message']);
  if (message === null) return null;
  return {
    step: typeof v['step'] === 'number' ? v['step'] : null,
    field: text(v['field']),
    at: text(v['at']) ?? '',
    message,
  };
}

export function problemsFrom(v: unknown): Problem[] {
  return Array.isArray(v) ? v.map(problemFrom).filter((p): p is Problem => p !== null) : [];
}

/** One file of `GET cases/file`. */
export function loadedFrom(doc: unknown, file: string): Loaded {
  const d = isObject(doc) ? doc : {};
  return {
    file,
    digest: text(d['digest']),
    doc: isObject(d['doc']) ? d['doc'] : null,
    refused: problemFrom(d['refused']),
    problems: problemsFrom(d['problems']),
  };
}

/** The ids of the cases a list runs, in order. */
export function casesOf(doc: Record<string, unknown> | null): string[] {
  const cases = doc?.['cases'];
  return Array.isArray(cases) ? cases.filter((c): c is string => typeof c === 'string') : [];
}

/** A new file: the head the schema asks for, and an empty body of its kind. */
export function newDoc(kind: FileKind, id: string, title: string, engine: string, steps: readonly Record<string, unknown>[] = []): Record<string, unknown> {
  const head: Record<string, unknown> = { schema: 'testing-case/1', kind, id, title };
  if (kind === 'case') return { ...head, engine, steps: [...steps] };
  if (kind === 'module') return { ...head, engine, targets: {} };
  return { ...head, cases: [] };
}

/** `items` with the one at `from` put at `to` (both clamped to the list). */
export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const out = [...items];
  if (from < 0 || from >= out.length) return out;
  const [item] = out.splice(from, 1) as [T];
  out.splice(Math.max(0, Math.min(to, out.length)), 0, item);
  return out;
}

/** One line of a comparison: in both, only in the file (`del`), or only in the draft (`add`). */
export interface DiffLine {
  kind: 'same' | 'del' | 'add';
  text: string;
}

/** Past this many lines on each side the comparison does not look for common lines: all of one, then all of the other. */
export const DIFF_MAX_LINES = 1500;

/** A document as the comparison shows it: indented JSON, one field per line. */
export function docLines(doc: unknown): string[] {
  return (JSON.stringify(doc, null, 2) ?? 'null').split('\n');
}

/**
 * The lines of `before` (the file) and `after` (the draft) as one list: the longest run of lines in common stays, the
 * rest is taken out (`del`) or put in (`add`), a removal before an addition at the same place.
 */
export function diffLines(before: readonly string[], after: readonly string[]): DiffLine[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endB = before.length;
  let endA = after.length;
  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
    endB--;
    endA--;
  }
  const head: DiffLine[] = before.slice(0, start).map((text) => ({ kind: 'same', text }));
  const tail: DiffLine[] = before.slice(endB).map((text) => ({ kind: 'same', text }));
  const b = before.slice(start, endB);
  const a = after.slice(start, endA);
  const middle: DiffLine[] = [];
  if (b.length > DIFF_MAX_LINES || a.length > DIFF_MAX_LINES) {
    for (const text of b) middle.push({ kind: 'del', text });
    for (const text of a) middle.push({ kind: 'add', text });
    return [...head, ...middle, ...tail];
  }
  // the length of the longest common run from each pair of places on
  const w = a.length + 1;
  const lcs = new Uint32Array((b.length + 1) * w);
  for (let i = b.length - 1; i >= 0; i--) {
    for (let j = a.length - 1; j >= 0; j--) {
      lcs[i * w + j] = b[i] === a[j] ? (lcs[(i + 1) * w + j + 1] as number) + 1 : Math.max(lcs[(i + 1) * w + j] as number, lcs[i * w + j + 1] as number);
    }
  }
  let i = 0;
  let j = 0;
  while (i < b.length || j < a.length) {
    if (i < b.length && j < a.length && b[i] === a[j]) {
      middle.push({ kind: 'same', text: b[i] as string });
      i++;
      j++;
    } else if (j >= a.length || (i < b.length && (lcs[(i + 1) * w + j] as number) >= (lcs[i * w + j + 1] as number))) {
      middle.push({ kind: 'del', text: b[i] as string });
      i++;
    } else {
      middle.push({ kind: 'add', text: a[j] as string });
      j++;
    }
  }
  return [...head, ...middle, ...tail];
}

/** A place in the tree: a group of a kind, a file, or a case as a member of a list (at `index` of its `cases`). */
export interface TreeNode {
  key: string;
  kind: 'group' | FileKind | 'member';
  label: string;
  /** The kind a group holds. */
  holds?: FileKind;
  /** The file of the node: the file itself, or for a member the list it is in. */
  file?: string;
  /** A member: the id of the case and its place in the list. */
  member?: { id: string; index: number };
  row?: FileRow;
  children: TreeNode[];
}

/**
 * The tree of the left column: one group per kind (cases, modules, lists), the files of each by name, and under a list
 * the cases it runs, in its order. `members` holds the cases of each list (by its file), as far as they were read.
 */
export function treeOf(rows: readonly FileRow[], members: Readonly<Record<string, readonly string[]>>): TreeNode[] {
  return KINDS.map((kind) => {
    const files = rows
      .filter((r) => (r.kind ?? kindOf(r.file)?.kind) === kind)
      .map((row): TreeNode => {
        const children =
          kind === 'list'
            ? (members[row.file] ?? []).map((id, index): TreeNode => ({
                key: `member:${row.file}:${index}`,
                kind: 'member',
                label: id,
                file: row.file,
                member: { id, index },
                children: [],
              }))
            : [];
        return { key: `file:${row.file}`, kind, label: row.id ?? kindOf(row.file)?.id ?? row.file, file: row.file, row, children };
      });
    return { key: `group:${kind}`, kind: 'group', label: kind, holds: kind, children: files };
  });
}

/** What the keys and the levels of a tree need of a node (`code.ts` has a tree of its own). */
export interface TreeLike<N> {
  key: string;
  children: readonly N[];
}

/** A node as it stands in the shown tree: its level (from 1), its place among its siblings and its parent. */
export interface Visible<N = TreeNode> {
  node: N;
  level: number;
  setsize: number;
  posinset: number;
  parent: string | null;
}

/** The nodes that are shown, top to bottom: a node's children only while it is expanded. */
export function visibleNodes<N extends TreeLike<N>>(tree: readonly N[], expanded: (key: string) => boolean): Visible<N>[] {
  const out: Visible<N>[] = [];
  const walk = (nodes: readonly N[], level: number, parent: string | null): void => {
    nodes.forEach((node, i) => {
      out.push({ node, level, setsize: nodes.length, posinset: i + 1, parent });
      if (node.children.length > 0 && expanded(node.key)) walk(node.children, level + 1, node.key);
    });
  };
  walk(tree, 1, null);
  return out;
}

/** Where the keys of the tree lead from `at` (the key of the focused node); `null`: nowhere. */
export function treeKey<N extends TreeLike<N>>(
  shown: readonly Visible<N>[],
  at: string,
  key: string,
  expanded: (key: string) => boolean,
): { focus?: string; expand?: string; collapse?: string } | null {
  const i = shown.findIndex((v) => v.node.key === at);
  if (i < 0) return shown[0] ? { focus: shown[0].node.key } : null;
  const here = shown[i] as Visible<N>;
  const parent = here.node.children.length > 0;
  switch (key) {
    case 'ArrowDown':
      return shown[i + 1] ? { focus: shown[i + 1]!.node.key } : null;
    case 'ArrowUp':
      return i > 0 ? { focus: shown[i - 1]!.node.key } : null;
    case 'Home':
      return { focus: shown[0]!.node.key };
    case 'End':
      return { focus: shown[shown.length - 1]!.node.key };
    case 'ArrowRight':
      if (!parent) return null;
      return expanded(here.node.key) ? { focus: here.node.children[0]!.key } : { expand: here.node.key };
    case 'ArrowLeft':
      if (parent && expanded(here.node.key)) return { collapse: here.node.key };
      return here.parent ? { focus: here.parent } : null;
    default:
      return null;
  }
}
