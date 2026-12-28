<script lang="ts">
  // The frame of both pages (the hub's and the web variant's): the bar with the mark and the menus (View, Options,
  // Help), the palette and its key, and the content. What is only one page's comes in: the mark, the lines of the help
  // menu, the behavior of the hub and the content.
  import { defaultKeymap, resolveKey, type ChordState } from 'appkit-ui/keymap';
  import MenuBar, { type Menu, type MenuItem } from 'appkit-ui/MenuBar.svelte';
  import SignOutButton from 'appkit-ui/SignOutButton.svelte';
  import type { Snippet } from 'svelte';
  import type { ExportFormat } from '../lib/exportView';
  import type { Key } from '../lib/i18n';
  import { waitsFor } from '../lib/guard';
  import { rowsOf, type View } from '../lib/model';
  import type { Reader } from '../lib/reader.svelte';
  import type { VersionsAsked } from '../lib/versionsAsked';
  import { viewMenu, viewMenuItems, type ViewRadio } from 'appkit-ui/viewTabMenu';
  import { shownView, VIEW_GROUPS, type ViewId } from '../lib/viewTabMenu';
  import Palette from './Palette.svelte';

  let {
    app,
    t,
    logo,
    help,
    versions,
    behavior = [],
    signOut,
    children,
  }: {
    app: Reader;
    t: (key: Key, params?: Record<string, string | number>) => string;
    logo: string;
    help: MenuItem[];
    /** What the window "Versions" shows, asked when it opens. */
    versions: () => Promise<VersionsAsked>;
    /** What the hub does by itself (the start with the login): a section of the tab Options; none in the web variant. */
    behavior?: MenuItem[];
    /** Only a page with a session of a hub has one: the button that ends it. */
    signOut?: () => void | Promise<void>;
    children: Snippet;
  } = $props();

  // The tab View holds the views only (viewTabMenu.ts): the overview flat, the stepped run and the release in a
  // submenu where the page has them. Its title names the view shown (`current`); a repository's page is none of them.
  const VIEW_WORDS: Record<ViewId, Key> = { overview: 'menu.overview', machines: 'menu.machines', step: 'menu.step', release: 'menu.release' };
  const shown = $derived(shownView(app));
  // The repositories whose commit waits for a release (the runner guard refused its run): counted in the bar wherever
  // one is but on the overview, which has the same count as its filter.
  const waits = (row: View): boolean => waitsFor(app.guards, row, app.released) !== null;
  const waiting = $derived(app.fleet ? rowsOf(app.fleet, { only: waits }).length : 0);
  function showWaiting(): void {
    app.onlyWaiting = true;
    app.close();
  }
  function viewItem(id: ViewId): ViewRadio {
    const open: Record<ViewId, () => void> = {
      overview: () => app.close(),
      machines: () => app.showMachines(),
      step: () => app.showStep(),
      release: () => app.showRelease(),
    };
    return { label: t(VIEW_WORDS[id]), checked: shown === id, onselect: open[id] };
  }
  const viewItems = $derived<MenuItem[]>(
    viewMenuItems(viewMenu({ can: (need) => (need === 'step' ? app.hasStep : app.hasMachines) }, VIEW_GROUPS), {
      view: viewItem,
      section: (group) => t(`menu.sec.${group}` as Key),
      submenu: (group) => ({ label: t(`menu.sub.${group}` as Key) }),
    }),
  );

  // The submenu Export of the tab View (after tasks-desktop's): the view shown, the overview or an open repository's
  // page, to a file, the clipboard or the printer. The texts come from a chunk of their own (lib/exportView.ts), loaded
  // as the tab opens, so a copy is written close to the click; the print is the browser's, with the print rules below.
  let exporter: Promise<typeof import('../lib/exportView')> | null = null;
  const loadExport = (): Promise<typeof import('../lib/exportView')> => (exporter ??= import('../lib/exportView'));
  const exported = $derived.by((): { kind: 'overview' | 'repo'; label: string } | null => {
    if (shown === 'overview' && app.fleet) return { kind: 'overview', label: t('menu.overview') };
    if (shown === null && app.repo !== null && app.repo.repo.key === app.openKey) return { kind: 'repo', label: app.repo.repo.name };
    return null;
  });
  let said = $state('');
  let saidTimer: ReturnType<typeof setTimeout> | undefined;
  function say(text: string): void {
    said = text;
    clearTimeout(saidTimer);
    saidTimer = setTimeout(() => (said = ''), 4000);
  }
  /** A copy the browser refused: the text to select by hand. */
  let fallback = $state<{ text: string; label: string } | null>(null);
  async function exportView(format: ExportFormat, how: 'save' | 'copy'): Promise<void> {
    const what = exported;
    const m = await loadExport();
    const doc =
      what?.kind === 'overview' && app.fleet
        ? m.overviewExport(app.fleet, rowsOf(app.fleet, { onlyRed: app.onlyRed, query: app.query, only: app.onlyWaiting ? waits : null }), format)
        : what?.kind === 'repo' && app.repo
          ? m.repoExport(app.repo, format)
          : null;
    if (!what || !doc) return;
    if (how === 'save') m.saveDoc(doc);
    else if (await m.copyDoc(doc)) say(t('copy.copied'));
    else fallback = { text: doc.text, label: t('export.text_of', { view: what.label, format: format.toUpperCase() }) };
  }
  const exportItems = (label: string): MenuItem[] => [
    { kind: 'info', label: t('menu.export_of', { view: label }) },
    { kind: 'section', label: t('menu.sec.save') },
    { kind: 'action', label: t('menu.save_csv'), onselect: () => void exportView('csv', 'save') },
    { kind: 'action', label: t('menu.save_json'), onselect: () => void exportView('json', 'save') },
    { kind: 'section', label: t('menu.sec.copy') },
    { kind: 'action', label: t('menu.copy_csv'), onselect: () => void exportView('csv', 'copy') },
    { kind: 'action', label: t('menu.copy_json'), onselect: () => void exportView('json', 'copy') },
    { kind: 'section', label: t('menu.sec.print') },
    { kind: 'action', label: t('menu.print_view'), onselect: () => window.print() },
  ];

  // The window "Versions" (Help): it and its words come with the first opening.
  let versionsShown = $state.raw<{ Window: typeof import('./Versions.svelte').default; asked: VersionsAsked } | null>(null);
  async function openVersions(): Promise<void> {
    try {
      const [view, asked] = await Promise.all([import('./Versions.svelte'), versions()]);
      said = '';
      versionsShown = { Window: view.default, asked };
    } catch {
      say(t('menu.versions_failed'));
    }
  }

  // The tab Options (no tab of its own for the display, decision D1 of the concept): what the overview shows, what the
  // hub does by itself (the start with the login, where there is one), and reading the page again.
  const menus = $derived<Menu[]>([
    {
      id: 'view',
      label: t('menu.view'),
      current: shown === null ? null : t(VIEW_WORDS[shown]),
      items: exported ? [...viewItems, { kind: 'submenu', label: t('menu.sub.export'), items: exportItems(exported.label) }] : viewItems,
      onopen: () => {
        if (exported) void loadExport();
      },
    },
    {
      id: 'options',
      label: t('menu.options'),
      items: [
        { kind: 'section', label: t('menu.sec.appearance') },
        { kind: 'check', label: t('fleet.only_red'), checked: app.onlyRed, onselect: () => (app.onlyRed = !app.onlyRed) },
        ...(behavior.length > 0 ? [{ kind: 'section' as const, label: t('menu.sec.behavior') }, ...behavior] : []),
        { kind: 'section', label: t('menu.sec.page') },
        { kind: 'action', label: t('menu.reload'), onselect: () => void app.reload() },
      ],
    },
    {
      id: 'help',
      label: t('menu.help'),
      items: [
        { kind: 'info', label: t('help.keys') },
        ...help,
        { kind: 'separator' },
        { kind: 'action', label: t('menu.versions'), onselect: () => void openVersions() },
      ],
    },
  ]);

  // The keyboard: Ctrl or Cmd and K open the palette, also from a field (the kit's map says so); no other key is used.
  let chord: ChordState = null;
  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing || app.phase !== 'ready') return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const typing = target !== null && target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], dialog') !== null;
    const result = resolveKey(
      defaultKeymap,
      { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey, typing },
      chord,
      Date.now(),
      true,
    );
    chord = result.chord;
    if (result.command?.name !== 'palette') return;
    event.preventDefault();
    app.openPalette();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<header>
  <span class="brand" translate="no"><img src={logo} alt="" width="20" height="20" />{t('app.title')}</span>
  {#if app.phase === 'ready'}
    <MenuBar {menus} label={t('menu.label')} labels={{ submenuCurrent: t('menu.current') }} />
  {/if}
  {#if app.phase === 'ready' && waiting > 0 && shown !== 'overview'}
    <button type="button" class="waiting" data-waiting-count onclick={showWaiting}>{t('waits.count', { n: waiting })}</button>
  {/if}
  <span class="said" role="status">{said}</span>
  {#if signOut}
    <span class="sign-out-slot"><SignOutButton label={t('session.sign_out')} onsignout={signOut} /></span>
  {/if}
</header>

{#if app.phase === 'ready'}
  <Palette {app} {t} />
{/if}
{#if versionsShown}
  <versionsShown.Window asked={versionsShown.asked} {t} onclose={() => (versionsShown = null)} />
{/if}
{#if fallback}
  {#await import('./ExportText.svelte') then { default: ExportText }}
    <ExportText text={fallback.text} label={fallback.label} {t} onclose={() => (fallback = null)} />
  {/await}
{/if}

<main>
  {@render children()}
</main>

<style>
  header {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.6rem 1rem;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 700;
  }
  .sign-out-slot {
    margin-left: auto;
  }
  /* as the mark of a row of the fleet (Overview.svelte): the same frame and colour */
  .waiting {
    padding: 0 0.35rem;
    border: 1px dashed currentColor;
    border-radius: 0.3rem;
    background: none;
    color: var(--warn);
    font: inherit;
    font-weight: 400;
  }
  main {
    padding: 1rem;
    max-width: 80rem;
  }
  .said:empty {
    display: none;
  }
  /* The print of the view: the view alone, without the bar and what is only for the screen (forms, buttons, the
     filter of the overview); the names of the repositories are buttons that read as links and stay. */
  @media print {
    header {
      display: none;
    }
    main {
      padding: 0;
      max-width: none;
    }
    main :global(:is(form, button:not(.link), .filter, .search, details:not([open]))) {
      display: none;
    }
  }
</style>
