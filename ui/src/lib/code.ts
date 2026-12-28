// The functions and classes of a repository (`GET targets` of the hub, `testing-targets/1` of the engine) as the tree the
// editor shows. What is a class and what is public the engine says; the page only groups, filters and words it.

export interface CodeParam {
  name: string;
  type: string | null;
  optional: boolean;
}

/** A spec file that names a target, with its last local result; `null`: it never ran. */
export interface CodeSpec {
  file: string;
  status: 'pass' | 'fail' | 'skip' | null;
  /** The file changed since. */
  stale: boolean;
}

export type CodeRole = 'class' | 'object' | 'module' | 'type';
export type CodeReason = 'annotation' | 'index' | 'factory' | 'user';

export interface CodeTarget {
  id: string;
  file: string;
  line: number;
  kind: 'function' | 'method' | 'class';
  module: string;
  name: string;
  public: boolean;
  params: CodeParam[];
  specs: CodeSpec[];
  /** Of a function: the class it belongs to. */
  class: string | null;
  /** Of a class; `null` with an engine that only knows the annotation above a table. */
  role: CodeRole | null;
  reason: CodeReason | null;
  constructor_: string | null;
  extends: string[];
  members: { name: string; line: number; params: string[]; target: string | null }[];
}

export interface CodeList {
  targets: CodeTarget[];
  omitted: number;
}

export interface CodeNode {
  key: string;
  kind: 'module' | CodeTarget['kind'];
  label: string;
  target?: CodeTarget;
  /** A function of an object that is no target of its own: its line and its parameters. */
  member?: { line: number; params: string[]; of: CodeTarget };
  children: CodeNode[];
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const word = <W extends string>(v: unknown, words: readonly W[]): W | null => words.find((w) => w === v) ?? null;
const texts = (v: unknown): string[] => list(v).filter((s): s is string => text(s) !== null);

/** The words of the hub why there is no list, and `reading`: ask again. */
export const CODE_STATUS = ['reading', 'no_code', 'unsupported', 'timeout', 'unavailable', 'failed'] as const;
export type CodeStatus = (typeof CODE_STATUS)[number];

/** The list in the answer of the hub, or its word why there is none. */
export function codeFrom(raw: unknown): CodeList | CodeStatus {
  const doc = obj(raw);
  if (doc['status'] !== 'ok') return word(doc['status'], CODE_STATUS) ?? 'failed';
  const seen = new Set<string>();
  const targets = list(doc['targets']).flatMap((t): CodeTarget[] => {
    const o = obj(t);
    const [id, file, module, name] = [text(o['id']), text(o['file']), text(o['module']), text(o['name'])];
    const kind = word(o['kind'], ['function', 'method', 'class']);
    // the page tells the rows apart by the id: one that is there twice stops it
    if (id === null || file === null || module === null || name === null || kind === null || seen.has(id)) return [];
    seen.add(id);
    return [
      {
        id,
        file,
        module,
        name,
        kind,
        line: count(o['line']),
        public: o['public'] === true,
        params: list(o['params']).flatMap((p) => {
          const { name: n, type, optional } = obj(p);
          return text(n) === null ? [] : [{ name: n as string, type: text(type), optional: optional === true }];
        }),
        specs: list(o['specs']).flatMap((s) => {
          const { file: f, status, stale } = obj(s);
          return text(f) === null ? [] : [{ file: f as string, status: word(status, ['pass', 'fail', 'skip']), stale: stale === true }];
        }),
        class: text(o['class']),
        role: word(o['role'], ['class', 'object', 'module', 'type']),
        reason: word(o['reason'], ['annotation', 'index', 'factory', 'user']),
        constructor_: text(o['constructor']),
        extends: texts(o['extends']),
        members: list(o['members']).flatMap((m) => {
          const { name: n, line, params, target } = obj(m);
          return text(n) === null ? [] : [{ name: n as string, line: count(line), params: texts(params), target: text(target) }];
        }),
      },
    ];
  });
  return { targets, omitted: count(doc['omitted']) };
}

export interface CodeView {
  /** `classes`: the functions of a class stand under it. `tables`: a class is a table like any other, only its functions show. */
  as: 'classes' | 'tables';
  /** Also the functions no other module can call. */
  internal: boolean;
  filter: string;
}

/**
 * The tree: one node per module, in it the classes with their functions, then the functions of the module. A module
 * table with an annotation is no class: its functions stand in the module. A module of which nothing is left is not there.
 */
export function codeTree(targets: readonly CodeTarget[], view: CodeView): CodeNode[] {
  const byId = new Map(targets.map((t) => [t.id, t]));
  const isClass = (t: CodeTarget): boolean => t.kind === 'class' && t.role !== 'module';
  const needle = view.filter.trim().toLowerCase();
  const hit = (...names: string[]): boolean => needle === '' || names.some((n) => n.toLowerCase().includes(needle));
  const leaf = (t: CodeTarget): CodeNode => ({ key: t.id, kind: t.kind, label: t.name, target: t, children: [] });

  const modules = new Map<string, { classes: CodeNode[]; functions: CodeNode[] }>();
  for (const t of targets) {
    let of = modules.get(t.module);
    if (!of) modules.set(t.module, (of = { classes: [], functions: [] }));
    if (t.kind === 'class') {
      if (view.as === 'tables' || !isClass(t)) continue;
      const own = hit(t.module, t.name);
      const members = t.members.flatMap((m, i): CodeNode[] => {
        const target = m.target === null ? undefined : byId.get(m.target);
        if (!own && !hit(m.name)) return [];
        return [target ? leaf(target) : { key: `${t.id}/${i}`, kind: 'function', label: m.name, member: { line: m.line, params: m.params, of: t }, children: [] }];
      });
      if (own || members.length > 0) of.classes.push({ key: t.id, kind: 'class', label: t.name, target: t, children: members });
      continue;
    }
    const owner = t.class === null ? undefined : byId.get(t.class);
    const inClass = owner !== undefined && isClass(owner);
    if (inClass && view.as === 'classes') continue;
    // what an instance is called with counts as reachable, whatever table holds it
    if (!view.internal && !t.public && !inClass) continue;
    if (hit(t.module, t.name)) of.functions.push(leaf(t));
  }
  return [...modules]
    .filter(([, of]) => of.classes.length + of.functions.length > 0)
    .map(([name, of]): CodeNode => ({ key: `module:${name}`, kind: 'module', label: name, children: [...of.classes, ...of.functions] }));
}

/** How many nodes there are below the modules. */
export function countNodes(tree: readonly CodeNode[]): number {
  return tree.reduce((n, node) => n + (node.kind === 'module' ? 0 : 1) + countNodes(node.children), 0);
}

/** `M.add(a: number, b?: number)`, as an annotation writes it. */
export function signature(node: CodeNode): string {
  if (node.kind === 'module' || node.kind === 'class') return node.label;
  const params = node.target ? node.target.params.map((p) => `${p.name}${p.optional ? '?' : ''}${p.type ? `: ${p.type}` : ''}`) : (node.member?.params ?? []);
  return `${node.label}(${params.join(', ')})`;
}

/** What the specs of a target say in one word: `red` when one failed last, `none` when no spec names it, else `named`. */
export function specState(target: CodeTarget): 'red' | 'none' | 'named' {
  if (target.specs.length === 0) return 'none';
  return target.specs.some((s) => s.status === 'fail') ? 'red' : 'named';
}

/** What a new test case of a function starts with. */
export interface CaseStart {
  id: string;
  title: string;
  steps: Record<string, unknown>[];
}

const PLACEHOLDERS: ReadonlyMap<string, unknown> = new Map<string, unknown>([['string', ''], ['number', 0], ['integer', 0], ['boolean', false], ['table', {}]]);

/**
 * A test case with one step that calls the function, or `null` for what a case cannot call: a class, a method (it needs
 * its object), an internal function. The name a case calls is what follows the table the module returns, as in the
 * engine (`prompt_cases.fn_of`). The arguments are placeholders of the types the annotations give, up to the first
 * parameter that is optional or has no such type; the note of the step names them all.
 */
export function caseOf(node: CodeNode, taken: readonly string[]): CaseStart | null {
  const target = node.target;
  if (!target || target.kind !== 'function' || !target.public) return null;
  const fn = target.name.replace(/^\w+\./, '');
  if (!/^[A-Za-z_][\w.]*$/.test(fn) || !/^[A-Za-z_][\w.-]*$/.test(target.module)) return null;
  const args: unknown[] = [];
  for (const p of target.params) {
    const value = p.optional || p.type === null ? undefined : PLACEHOLDERS.get(p.type);
    if (value === undefined) break;
    args.push(value);
  }
  const base = `${target.module}.${fn}`.replaceAll('.', '-');
  const used = new Set(taken.map((id) => id.toLowerCase()));
  let id = base;
  for (let n = 2; used.has(id.toLowerCase()); n += 1) id = `${base}-${n}`;
  return {
    id,
    title: `${target.module}: ${fn}`,
    steps: [{ call: { require: target.module, fn }, ...(args.length > 0 ? { args } : {}), note: signature(node) }],
  };
}
