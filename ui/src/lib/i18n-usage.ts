// The words of the section on functions that ran and that no spec names (views/Usage.svelte), in English and German: a
// dictionary of its own that comes with its chunk, as the editor's does (i18n-editor.ts).

import { addWords } from './i18n';

const en = {
  'usage.heading': 'Used often, named by no spec',
  'usage.intro': 'How often the functions of this repository ran in Neovim, counted by runtime-analysis.nvim on each machine; the most used first. That no spec names a function does not mean that no test reaches it.',
  'usage.strict': 'Also functions whose name a spec uses',
  'usage.col.function': 'Function',
  'usage.col.task': 'Task',
  'usage.span': '{from} to {to}, sessions: {n}',
  'usage.runs': '{n}×',
  'usage.per_session': '{n} per session',
  'usage.zero': 'not in this time',
  'usage.unwatched': 'not watched',
  'usage.name_only': 'a spec uses the name only',
  'usage.none': 'Every function of this repository is named by a spec.',
  'usage.more': 'Show {n} more',
  'usage.omitted': 'Not listed here: {n}, all used less.',
  'usage.unplaced': '{machine}: no function was found for {names} of the counted names (calls behind them: {calls}).',
  'usage.unread': 'The counts of {machine} could not be read.',
  'usage.task.asking': 'Asking testing.nvim …',
  'usage.task.refused': 'testing.nvim hands no finding of this function over: the repository is not released for that, or the function is gone.',
  'usage.task.failed': 'testing.nvim did not answer. Try again.',
  'hint.form.usage.strict': 'The strict list: a spec that uses the name of a function counts only when it loads its module; the name alone can mean another function.',
};

export type UsageKey = keyof typeof en;

const de: Record<UsageKey, string> = {
  'usage.heading': 'Oft benutzt, kein Spec nennt sie',
  'usage.intro': 'Wie oft die Funktionen dieses Repos in Neovim liefen, je Maschine gezählt von runtime-analysis.nvim; die meistbenutzten zuerst. Dass kein Spec eine Funktion nennt, heißt nicht, dass kein Test sie erreicht.',
  'usage.strict': 'Auch Funktionen, deren Namen ein Spec verwendet',
  'usage.col.function': 'Funktion',
  'usage.col.task': 'Task',
  'usage.span': '{from} bis {to}, Sitzungen: {n}',
  'usage.runs': '{n}×',
  'usage.per_session': '{n} je Sitzung',
  'usage.zero': 'in diesem Zeitraum nicht',
  'usage.unwatched': 'nicht beobachtet',
  'usage.name_only': 'ein Spec verwendet nur den Namen',
  'usage.none': 'Jede Funktion dieses Repos nennt ein Spec.',
  'usage.more': '{n} weitere zeigen',
  'usage.omitted': 'Hier nicht aufgeführt: {n}, alle seltener benutzt.',
  'usage.unplaced': '{machine}: Zu {names} der gezählten Namen fand sich keine Funktion (Aufrufe dahinter: {calls}).',
  'usage.unread': 'Die Zahlen von {machine} waren nicht lesbar.',
  'usage.task.asking': 'testing.nvim wird gefragt …',
  'usage.task.refused': 'testing.nvim gibt zu dieser Funktion keinen Befund heraus: das Repo ist dafür nicht freigegeben, oder es gibt die Funktion nicht mehr.',
  'usage.task.failed': 'testing.nvim hat nicht geantwortet. Noch einmal versuchen.',
  'hint.form.usage.strict': 'Die strenge Liste: Ein Spec, das den Namen einer Funktion verwendet, zählt nur, wenn es ihr Modul lädt; der Name allein kann eine andere Funktion meinen.',
};

export const USAGE_DICTIONARIES = { en, de } as const;

addWords(USAGE_DICTIONARIES);
