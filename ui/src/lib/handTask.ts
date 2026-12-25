// "Make a task": the intent goes to the clipboard, and the hub opens tasks-desktop, where the person pastes it into its
// own form (lib/intent.ts). Used at a finding (views/Detail.svelte) and at a function no spec names (views/Usage.svelte).
import type { App } from './app.svelte';
import type { Key } from './i18n';

/** The sentence beside the button; `show`: the browser refused the clipboard, so the intent itself is shown. */
export interface Handed {
  said: Key;
  bad: boolean;
  show: boolean;
}

export async function handTask(hub: App | null, text: string): Promise<Handed> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return { said: 'findings.task.failed', bad: true, show: true };
  }
  // Without a hub that knows tasks-desktop (the web variant, a phone) the page only copies.
  if (!hub?.handover?.tasksApp) return { said: 'findings.task.copied', bad: false, show: false };
  const opened = hub.handover.tasksApp.installed ? await hub.openTasks() : 'not_installed';
  const said: Key = opened === 'intent' ? 'findings.task.opened' : opened === 'page' ? 'findings.task.page' : opened === 'not_installed' ? 'findings.task.missing' : 'findings.task.unstarted';
  return { said, bad: opened === 'not_installed' || opened === 'failed', show: false };
}
