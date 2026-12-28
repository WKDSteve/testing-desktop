// The steps of a test case as the rows of the editor's table: the action of each step chosen from the catalog that the
// core of the hub gives for the case's engine (`cases/catalog`), the target and the value as inputs of the type the
// catalog names. What is typed is turned into the value of the step here only as far as its form goes (a number, JSON
// of a structure); whether the step is right is the core's to say (`cases/check`). No DOM, no hub.

/** One field of an action as the engine of the case takes it. */
export interface FieldSpec {
  name: string;
  type: string;
  summary: string | null;
  required: boolean;
  min: number | null;
  max: number | null;
  values: string[];
}

export interface ActionSpec {
  action: string;
  fields: FieldSpec[];
}

/** The catalog of one engine. */
export interface Catalog {
  engine: string;
  engines: string[];
  steps: ActionSpec[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The answer of `cases/catalog`; `null` when it is none. */
export function catalogFrom(doc: unknown): Catalog | null {
  if (!isObject(doc) || typeof doc['engine'] !== 'string' || !Array.isArray(doc['steps'])) return null;
  const steps: ActionSpec[] = [];
  for (const s of doc['steps']) {
    if (!isObject(s) || typeof s['action'] !== 'string') continue;
    const fields: FieldSpec[] = [];
    for (const f of Array.isArray(s['fields']) ? s['fields'] : []) {
      if (!isObject(f) || typeof f['name'] !== 'string' || typeof f['type'] !== 'string') continue;
      fields.push({
        name: f['name'],
        type: f['type'],
        summary: typeof f['summary'] === 'string' ? f['summary'] : null,
        required: f['required'] === true,
        min: num(f['min']),
        max: num(f['max']),
        values: strings(f['values']),
      });
    }
    steps.push({ action: s['action'], fields });
  }
  return { engine: doc['engine'], engines: strings(doc['engines']), steps };
}

/** How a field is typed in: its input. */
export type InputKind = 'text' | 'integer' | 'number' | 'boolean' | 'true' | 'enum' | 'json' | 'target';

/** The types whose value may be a target of a module (`{ "module", "target" }`) or a selector, a name, an expression. */
const TARGET_TYPES = new Set(['target', 'js_or_target', 'want', 'element', 'selector', 'selector_or_false']);

export function inputOf(field: FieldSpec): InputKind {
  switch (field.type) {
    case 'ms':
    case 'integer':
      return 'integer';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'true':
      return 'true';
    case 'enum':
      return 'enum';
    case 'table':
    case 'json':
    case 'json_list':
    case 'call_target':
      return 'json';
    default:
      return TARGET_TYPES.has(field.type) ? 'target' : 'text';
  }
}

/** Whether a field can take a target of a module. */
export function takesModule(field: FieldSpec): boolean {
  return field.type === 'target' || field.type === 'js_or_target' || field.type === 'want' || field.type === 'element';
}

/** A target of a module in place of the value: `{ "module": <id>, "target": <name> }`, nothing else. */
export interface Use {
  module: string;
  target: string;
}

export function useOf(v: unknown): Use | null {
  if (!isObject(v)) return null;
  const keys = Object.keys(v);
  if (keys.length !== 2 || typeof v['module'] !== 'string' || typeof v['target'] !== 'string') return null;
  return { module: v['module'], target: v['target'] };
}

/** A value as the text of its input. */
export function textOf(field: FieldSpec, value: unknown): string {
  if (value === undefined || value === null) return '';
  const kind = inputOf(field);
  if (typeof value === 'string' && kind !== 'json') return value;
  if (typeof value === 'number' && (kind === 'integer' || kind === 'number')) return String(value);
  if (kind === 'target' && value === false) return 'false';
  return JSON.stringify(value);
}

/** What typing `text` into a field gives: a value, nothing (the field is left out), or why the text is not one. */
export type Parsed = { ok: true; value: unknown } | { ok: false; problem: 'number' | 'integer' | 'json' };

export function parseText(field: FieldSpec, text: string): Parsed {
  const kind = inputOf(field);
  const trimmed = text.trim();
  if (trimmed === '' && kind !== 'text' && kind !== 'target') return { ok: true, value: undefined };
  switch (kind) {
    case 'integer':
    case 'number': {
      const n = Number(trimmed);
      if (!Number.isFinite(n)) return { ok: false, problem: 'number' };
      if (kind === 'integer' && !Number.isInteger(n)) return { ok: false, problem: 'integer' };
      return { ok: true, value: n };
    }
    case 'json':
      try {
        return { ok: true, value: JSON.parse(trimmed) as unknown };
      } catch {
        return { ok: false, problem: 'json' };
      }
    case 'target':
      // `{ role, name }` and the like are written as JSON; a selector or a name as it is; `false` for "no frame"
      if (trimmed.startsWith('{')) {
        try {
          return { ok: true, value: JSON.parse(trimmed) as unknown };
        } catch {
          return { ok: false, problem: 'json' };
        }
      }
      if (field.type === 'selector_or_false' && trimmed === 'false') return { ok: true, value: false };
      return { ok: true, value: text };
    default:
      return { ok: true, value: text };
  }
}

/** The action of a step: its first field that is an action of the catalog (as the core reads it). */
export function actionOf(step: Record<string, unknown>, catalog: Catalog | null): string | null {
  // a step of a file the core reads with a problem ("a step is an object") has no action
  if (typeof step !== 'object' || step === null || Array.isArray(step)) return null;
  if (!catalog) return Object.keys(step)[0] ?? null;
  for (const a of catalog.steps) if (a.action in step) return a.action;
  return Object.keys(step).find((k) => k !== 'note') ?? null;
}

export function specOf(catalog: Catalog | null, action: string | null): ActionSpec | null {
  return catalog?.steps.find((s) => s.action === action) ?? null;
}

/** A field of no input of its own in the table: the action itself, `value`, `note`. */
export const OWN_COLUMNS = new Set(['value', 'note']);

/** The fields of an action besides its action field, `value` and `note`: the further fields of a row. */
export function moreFields(spec: ActionSpec | null): FieldSpec[] {
  return spec ? spec.fields.filter((f) => f.name !== spec.action && !OWN_COLUMNS.has(f.name)) : [];
}

/**
 * The step with another action: the value of the action field stays where the old and the new action take the same
 * kind of input, and so do the fields both have (`value`, `note`, `timeout`); the rest goes.
 */
export function withAction(step: Record<string, unknown>, from: string | null, to: string, catalog: Catalog | null): Record<string, unknown> {
  const old = specOf(catalog, from);
  const next = specOf(catalog, to);
  const out: Record<string, unknown> = {};
  const oldMain = old?.fields.find((f) => f.name === from);
  const newMain = next?.fields.find((f) => f.name === to);
  const main = from ? step[from] : undefined;
  if (newMain && oldMain && main !== undefined && inputOf(oldMain) === inputOf(newMain)) out[to] = main;
  else if (newMain && useOf(main) && takesModule(newMain)) out[to] = main;
  else out[to] = newMain && inputOf(newMain) === 'true' ? true : '';
  for (const f of next?.fields ?? []) {
    if (f.name === to) continue;
    if (f.name in step && old?.fields.some((o) => o.name === f.name && o.type === f.type)) out[f.name] = step[f.name];
  }
  return out;
}

/** A new step of an action: its action field empty (or `true` where only `true` goes). */
export function newStep(action: string, catalog: Catalog | null): Record<string, unknown> {
  return withAction({}, null, action, catalog);
}

/** A field set to a value; `undefined` takes it out. The order of the fields is the core's to set when it writes. */
export function withField(step: Record<string, unknown>, name: string, value: unknown): Record<string, unknown> {
  const out = { ...step };
  if (value === undefined) delete out[name];
  else out[name] = value;
  return out;
}

/** The fields of a step whose text the engine never fills in. */
const NO_TEXTS = new Set(['note', 'as', 'on', 'model']);

/** Whether a field takes `${name}`: it is typed as text (JSON holds texts too) and the engine fills its texts in. */
export function takesKept(field: FieldSpec): boolean {
  const kind = inputOf(field);
  return !NO_TEXTS.has(field.name) && (kind === 'text' || kind === 'target' || kind === 'json');
}

/** The names under which the steps before step `index` (from 0) keep a value (`as`), each once, in the order of the steps. */
export function keptBefore(steps: readonly unknown[], index: number): string[] {
  const names = new Set<string>();
  for (const step of steps.slice(0, index)) {
    const name = isObject(step) ? step['as'] : undefined;
    if (typeof name === 'string' && name !== '') names.add(name);
  }
  return [...names];
}

/** `text` with `${name}` in place of what is selected from `from` to `to`, and where the caret stands after it. */
export function insertKept(text: string, from: number, to: number, name: string): { text: string; caret: number } {
  const put = '${' + name + '}';
  return { text: text.slice(0, from) + put + text.slice(to), caret: from + put.length };
}

/** The problems of the core for one cell: the step (from 1) and the field; `null` field: the step as a whole. */
export function problemsAt<P extends { step: number | null; field: string | null }>(problems: readonly P[], step: number, field: string | null): P[] {
  return problems.filter((p) => p.step === step && (field === null ? p.field === null : p.field === field));
}

/** The targets of a module as `[name, target]` pairs, by name. */
export function targetsOf(doc: Record<string, unknown> | null): [string, unknown][] {
  const targets = doc?.['targets'];
  return isObject(targets) ? Object.entries(targets).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : [];
}
