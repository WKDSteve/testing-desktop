// A module in a test case, as the editor shows it: the steps in a row that take their target from the same module are
// one module step, under a head that names the module, and every target of the module (as the module file is now)
// that none of them uses yet is a row of its own without an action. Such a row is not in the file: giving it an action
// makes it a step there. So a target added to a module shows in every case that uses the module, and a step whose
// target the module no longer has is marked by the core. No DOM, no hub.

import { actionOf, specOf, takesModule, useOf, type Catalog } from './steps';

export type TableRow =
  | { kind: 'head'; module: string; known: boolean }
  | { kind: 'step'; index: number; module: string | null }
  | { kind: 'slot'; module: string; target: string; at: number };

/** The module a step takes its target from, if it does. */
export function moduleOf(step: Record<string, unknown>, catalog: Catalog | null): { module: string; target: string } | null {
  const action = actionOf(step, catalog);
  return action ? useOf(step[action]) : null;
}

/**
 * The rows of the table: every step, a head before each run of steps of one module, and after the run the targets of
 * the module that the run does not use (`targets`: the names of the targets of each module, by id).
 */
export function tableRows(
  steps: readonly Record<string, unknown>[],
  catalog: Catalog | null,
  targets: Readonly<Record<string, readonly string[]>>,
): TableRow[] {
  const out: TableRow[] = [];
  let i = 0;
  while (i < steps.length) {
    const first = moduleOf(steps[i] as Record<string, unknown>, catalog);
    if (!first) {
      out.push({ kind: 'step', index: i, module: null });
      i += 1;
      continue;
    }
    const module = first.module;
    const known = module in targets;
    out.push({ kind: 'head', module, known });
    const used = new Set<string>();
    while (i < steps.length) {
      const use = moduleOf(steps[i] as Record<string, unknown>, catalog);
      if (use?.module !== module) break;
      used.add(use.target);
      out.push({ kind: 'step', index: i, module });
      i += 1;
    }
    for (const target of targets[module] ?? []) {
      if (!used.has(target)) out.push({ kind: 'slot', module, target, at: i });
    }
  }
  return out;
}

/** The actions of the catalog whose action field can take a target of a module, in its order. */
export function moduleActions(catalog: Catalog | null): string[] {
  return (catalog?.steps ?? []).filter((s) => s.fields.some((f) => f.name === s.action && takesModule(f))).map((s) => s.action);
}

/**
 * The steps a module dropped into a case starts with: one step on its first target, with the first action that takes
 * a target (`wait`: the element is there); its other targets follow as rows to give an action. A module without a
 * target, or a catalog without such an action, gives none.
 */
export function stepsForModule(module: string, targets: readonly string[], catalog: Catalog | null): Record<string, unknown>[] {
  const action = moduleActions(catalog)[0];
  const target = targets[0];
  if (!action || target === undefined) return [];
  return [{ [action]: { module, target } }];
}

/** A step of `action` on a target of a module, for a row that had none. */
export function stepForSlot(action: string, module: string, target: string, catalog: Catalog | null): Record<string, unknown> {
  const spec = specOf(catalog, action);
  const step: Record<string, unknown> = { [action]: { module, target } };
  // a required field besides the action (the value of `fill`) starts empty, so the core names it until it is given
  for (const f of spec?.fields ?? []) if (f.required && f.name !== action) step[f.name] = '';
  return step;
}
