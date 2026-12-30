// The words of the frame of the page on a hub and of the web variant (views/Frame.svelte): those of the kit's shell, and
// what this app says in its tabs, its status bar and its options. The phone has no such frame and does not carry them.

import { shellTexts, type ShellKey } from 'appkit-ui/shell';
import { addWords } from './i18n';

const own = {
  en: {
    'shell.area': 'Testing',
    'shell.tabs': 'Views of Testing',
    'shell.actions': 'Actions',
    'shell.options': 'Options…',
    'shell.release': 'Release',
    'shell.step': 'Chosen step',
    'shell.f6': 'F6: the next part of the page, Shift+F6: the one before',
    'shell.options_failed': 'The options could not be loaded.',
    'options.general': 'General',
    'options.about': 'About',
    'options.reading': 'The versions are being read…',
    'hint.form.options.only_red': 'Shows only the repositories whose newest run is red. The same switch stands above the list.',
    'hint.form.options.autostart': 'Starts the hub when you log in to this computer. hub-desktop shows the same switch.',
    'status.hub': 'Hub',
    'status.hub.starting': 'connecting…',
    'status.hub.live': 'connected',
    'status.hub.reconnecting': 'connecting again…',
    'status.hub.offline': 'not reachable',
    'status.engine': 'Engine',
    'status.engine.hint': 'What answers, and what it reads',
    'status.folder': 'Folder',
    'status.export': 'Data',
    'status.waiting': 'Release',
    'status.waiting.hint': 'Shows only the repositories that wait',
  },
  de: {
    'shell.area': 'Testing',
    'shell.tabs': 'Ansichten von Testing',
    'shell.actions': 'Aktionen',
    'shell.options': 'Optionen…',
    'shell.release': 'Freigabe',
    'shell.step': 'Gewählter Schritt',
    'shell.f6': 'F6: der nächste Bereich der Seite, Umschalt+F6: der vorige',
    'shell.options_failed': 'Die Optionen konnten nicht geladen werden.',
    'options.general': 'Allgemein',
    'options.about': 'Über',
    'options.reading': 'Die Versionen werden gelesen…',
    'hint.form.options.only_red': 'Zeigt nur die Repositories, deren neuester Lauf rot ist. Derselbe Schalter steht über der Liste.',
    'hint.form.options.autostart': 'Startet den Hub, wenn du dich an diesem Rechner anmeldest. hub-desktop zeigt denselben Schalter.',
    'status.hub': 'Hub',
    'status.hub.starting': 'verbindet…',
    'status.hub.live': 'verbunden',
    'status.hub.reconnecting': 'verbindet neu…',
    'status.hub.offline': 'nicht erreichbar',
    'status.engine': 'Engine',
    'status.engine.hint': 'Was antwortet und was es liest',
    'status.folder': 'Ordner',
    'status.export': 'Daten',
    'status.waiting': 'Freigabe',
    'status.waiting.hint': 'Zeigt nur die Repositories, die warten',
  },
} as const;

export type ShellWord = keyof (typeof own)['en'] | ShellKey;

export const SHELL_DICTIONARIES: Record<'en' | 'de', Record<string, string>> = {
  en: { ...shellTexts.en, ...own.en },
  de: { ...shellTexts.de, ...own.de },
};

addWords(SHELL_DICTIONARIES);
