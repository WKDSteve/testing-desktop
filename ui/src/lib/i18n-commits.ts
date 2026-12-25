// The words of the CI state of named commits (views/Commits.svelte), in English and German: a dictionary of its own
// that comes with its chunk, as the editor's does (i18n-editor.ts).

import { addWords } from './i18n';

const en = {
  'commits.heading': 'CI state of these commits',
  'commits.intro': 'Read from GitHub just now or up to a minute ago. Nothing here reads again by itself.',
  'commits.asking': 'asking…',
  'commits.busy': 'Asking GitHub: {n} of {total} read.',
  'commits.done': 'All {total} read.',
  'commits.commit': 'Commit',
  'commits.state': 'CI run',
  'commits.no_run': 'no run for this commit',
  'commits.no_github': 'not on GitHub',
  'commits.cancelled': 'cancelled',
  'commits.no_repo': 'This repository is not in the fleet.',
  'commits.unknown_commit': 'The checkout does not know this commit. It may have to be fetched first.',
  'commits.not_asked': 'GitHub is not asked: no token, or switched off (see Help).',
  'commits.unsupported': 'The installed testing.nvim cannot say this about a named commit yet.',
  'commits.failed': 'Could not be read: {message}',
  'commits.again': 'Read again',
  'commits.close': 'Close',
};

export type CommitsKey = keyof typeof en;

const de: Record<CommitsKey, string> = {
  'commits.heading': 'CI-Stand dieser Commits',
  'commits.intro': 'Gerade eben oder vor höchstens einer Minute von GitHub gelesen. Von selbst liest hier nichts neu.',
  'commits.asking': 'wird gefragt…',
  'commits.busy': 'GitHub wird gefragt: {n} von {total} gelesen.',
  'commits.done': 'Alle {total} gelesen.',
  'commits.commit': 'Commit',
  'commits.state': 'CI-Lauf',
  'commits.no_run': 'kein Lauf zu diesem Commit',
  'commits.no_github': 'nicht auf GitHub',
  'commits.cancelled': 'abgebrochen',
  'commits.no_repo': 'Dieses Repository gehört nicht zur Flotte.',
  'commits.unknown_commit': 'Der Checkout kennt diesen Commit nicht. Vielleicht muss er erst geholt werden (fetch).',
  'commits.not_asked': 'GitHub wird nicht gefragt: kein Token, oder abgeschaltet (siehe Hilfe).',
  'commits.unsupported': 'Das installierte testing.nvim kann das zu einem benannten Commit noch nicht sagen.',
  'commits.failed': 'Nicht lesbar: {message}',
  'commits.again': 'Neu lesen',
  'commits.close': 'Schließen',
};

export const COMMITS_DICTIONARIES = { en, de } as const;

addWords(COMMITS_DICTIONARIES);
