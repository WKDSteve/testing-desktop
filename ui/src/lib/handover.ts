// What the hub knows about a finding handed to tasks-desktop (`GET /api/testing/handover`, hub `handover.rs`): is
// tasks-desktop on this machine, and which tasks name the findings of the repository already. Read as untrusted
// input: only an id of the form of a task id is shown or sent back.

/** A task that names a finding. */
export interface TaskLink {
  id: string;
  status: string | null;
}

export interface Handover {
  /** tasks-desktop on this machine; `null`: the hub looks for none. */
  tasksApp: { installed: boolean; running: boolean } | null;
  /** rules-desktop on this machine, for the rule a finding names; `null`: the hub looks for none (an older hub). */
  rulesApp: { installed: boolean; running: boolean } | null;
  /** The tasks by the fingerprint of the finding; `null`: the hub could not ask (no vault named, no engine). */
  links: Map<string, TaskLink[]> | null;
}

/** What an `open` of tasks-desktop came to. */
export type Opened = 'intent' | 'task' | 'rule' | 'page' | 'not_installed' | 'failed';

const PART = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** Is this the id of a task, `<area>/<slug>`, as the hub takes it (`launch::is_task_id`)? */
export function isTaskId(id: unknown): id is string {
  if (typeof id !== 'string' || id.length > 200 || id.includes('..')) return false;
  const parts = id.split('/');
  return parts.length === 2 && parts.every((p) => PART.test(p));
}

/** Is this the id of a rule as the rule sets write it (`LUA-01`), the form the hub takes (`handover::is_rule_id`)? */
export function isRuleId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Z][A-Z0-9]{0,19}-[0-9]{1,4}$/.test(id);
}

export function handoverOf(doc: unknown): Handover {
  const d = (doc && typeof doc === 'object' ? doc : {}) as Record<string, unknown>;
  const presence = (v: unknown) => {
    const a = v as Record<string, unknown> | null | undefined;
    return a && typeof a === 'object' ? { installed: a['installed'] === true, running: a['running'] === true } : null;
  };
  const tasksApp = presence(d['tasks_app']);
  const rulesApp = presence(d['rules_app']);
  const raw = d['links'];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { tasksApp, rulesApp, links: null };
  const links = new Map<string, TaskLink[]>();
  for (const [fp, list] of Object.entries(raw)) {
    if (!/^[0-9a-f]{8,64}$/i.test(fp) || !Array.isArray(list)) continue;
    const tasks = list
      .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object' && isTaskId((t as Record<string, unknown>)['id']))
      .map((t) => ({ id: t['id'] as string, status: typeof t['status'] === 'string' && /^[a-z-]{1,20}$/.test(t['status']) ? t['status'] : null }));
    if (tasks.length > 0) links.set(fp, tasks);
  }
  return { tasksApp, rulesApp, links };
}
