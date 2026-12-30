<script lang="ts" module>
  /** The start with the login, the same state as the tile of hub-desktop. */
  export interface Login {
    on: boolean;
    /** The last switch did not go through. */
    failed: boolean;
    toggle: () => Promise<void>;
  }
  export type OptionsPageId = 'general' | 'about';
</script>

<script lang="ts">
  // The frame of both pages (the hub's and the web variant's), in the shell of the kit (appkit-ui/shell): the bar with
  // the mark and the menus, the views as tabs, the shown view, the chosen step of a run in the panel on the right (it
  // announces itself, StepView.svelte), and what lasts in the status bar. Until the page is ready there is nothing to go
  // to: its state stands alone under the bar. What is only one page's comes in: the mark, fields of the status bar, the
  // start with the login and the content.
  import { defaultKeymap, resolveKey, type ChordState } from 'appkit-ui/keymap';
  import MenuBar, { type Menu, type MenuItem } from 'appkit-ui/MenuBar.svelte';
  import { ShellState, tabPanel, type RailItem, type ShellStore, type StatusField } from 'appkit-ui/shell';
  import Shell from 'appkit-ui/Shell.svelte';
  import SignOutButton from 'appkit-ui/SignOutButton.svelte';
  import StatusBar from 'appkit-ui/StatusBar.svelte';
  import TabStrip from 'appkit-ui/TabStrip.svelte';
  import { tick, type Snippet } from 'svelte';
  import type { ExportFormat } from '../lib/exportView';
  import type { Key } from '../lib/i18n';
  import '../lib/i18n-shell';
  import { waitsFor } from '../lib/guard';
  import { rowsOf, type View } from '../lib/model';
  import type { Reader } from '../lib/reader.svelte';
  import type { VersionsAsked } from '../lib/versionsAsked';
  import { shownView, tabOf, viewsOf, type ViewId } from '../lib/views';
  import Palette from './Palette.svelte';

  let {
    app,
    t,
    logo,
    status,
    actions = [],
    versions,
    login = null,
    signOut,
    over,
    children,
  }: {
    app: Reader;
    t: (key: Key, params?: Record<string, string | number>) => string;
    logo: string;
    /** What this page says in the status bar, before the repositories that wait for a release. */
    status: readonly StatusField[];
    /** What only this page can do: at the end of the menu Actions. */
    actions?: MenuItem[];
    /** What "About" in the options shows, asked when it opens. */
    versions: () => Promise<VersionsAsked>;
    /** Only a hub starts with the login. */
    login?: Login | null;
    /** Only a page with a session of a hub has one: the button that ends it. */
    signOut?: () => void | Promise<void>;
    /** Dialogs over the page: outside the content, which cannot be used while a panel lies over it. */
    over?: Snippet;
    children: Snippet;
  } = $props();

  // ── the views ──────────────────────────────────────────────────────────────────────────────────────────────────

  const VIEW_WORDS: Record<ViewId, Key> = { overview: 'menu.overview', machines: 'menu.machines', step: 'menu.step', release: 'shell.release' };
  const PANEL = 'view';
  const shown = $derived(shownView(app));
  const tab = $derived(tabOf(app));
  // In a new browser tab the address leads there; the overview is where the page starts.
  const views = $derived(viewsOf(app).map((id) => ({ id, label: t(VIEW_WORDS[id]), href: id === 'overview' ? '#' : `#view=${id}` })));
  function show(id: string): void {
    if (id === 'machines') app.showMachines();
    else if (id === 'step') app.showStep();
    else if (id === 'release') app.showRelease();
    else app.close();
  }

  function storage(): ShellStore | null {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }
  const shell = new ShellState('testing-desktop.shell', storage());
  // The stepped run announces itself, with its panel (Step.svelte, StepView.svelte).
  $effect(() => (tab === 'step' ? undefined : shell.show({ id: tab, label: t(VIEW_WORDS[tab]) })));

  // One area: the kit draws its rail always (with one area there should be none, see the spec of the kit).
  const rail = $derived<RailItem[]>([{ id: 'testing', label: t('shell.area'), icon: areaIcon, current: true, onselect: () => app.close() }]);
  const railEnd = $derived<RailItem[]>([{ id: 'options', label: t('menu.options'), icon: optionsIcon, onselect: () => void openOptions('general') }]);

  // The content scrolls, not the window. A view comes back where it was left; the page of a repository starts at its top.
  const place = $derived(shown ?? `repo ${app.openKey}`);
  const scrolls = new Map<string, number>();
  const contentOf = (): HTMLElement | null => document.getElementById(PANEL)?.closest('main') ?? null;
  $effect.pre(() => {
    const at = place;
    const top = shown === null ? 0 : (scrolls.get(at) ?? 0);
    void tick().then(() => {
      const main = contentOf();
      if (main) main.scrollTop = top;
    });
    return () => void scrolls.set(at, contentOf()?.scrollTop ?? 0);
  });

  // ── the status bar ─────────────────────────────────────────────────────────────────────────────────────────────

  // The repositories whose commit waits for a release (the runner guard refused its run).
  const waits = (row: View): boolean => waitsFor(app.guards, row, app.released) !== null;
  const waiting = $derived(app.fleet ? rowsOf(app.fleet, { only: waits }).length : 0);
  function showWaiting(): void {
    app.onlyWaiting = true;
    app.close();
  }
  const fields = $derived<StatusField[]>([
    ...status,
    ...(waiting === 0
      ? []
      : [
          {
            id: 'waiting',
            label: t('status.waiting'),
            text: t('waits.count', { n: waiting }),
            tone: 'warn' as const,
            hint: t('status.waiting.hint'),
            onselect: showWaiting,
          },
        ]),
  ]);

  // ── the menus ──────────────────────────────────────────────────────────────────────────────────────────────────

  // The submenu Export of the menu Actions (after tasks-desktop's): the view shown, the overview or an open repository's
  // page, to a file, the clipboard or the printer. The texts come from a chunk of their own (lib/exportView.ts), loaded
  // as the menu opens, so a copy is written close to the click; the print is the browser's, with the print rules below.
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

  // The options and their words come with the first opening, and stay.
  let Options = $state.raw<typeof import('./Options.svelte').default | null>(null);
  let optionsPage = $state<OptionsPageId | null>(null);
  let optionsAsked = $state(0);
  async function openOptions(page: OptionsPageId): Promise<void> {
    try {
      Options ??= (await import('./Options.svelte')).default;
    } catch {
      say(t('shell.options_failed'));
      return;
    }
    said = '';
    optionsPage = page;
    optionsAsked += 1;
  }

  // The menus hold actions only; the views are the tabs.
  const menus = $derived<Menu[]>([
    {
      id: 'actions',
      label: t('shell.actions'),
      items: [
        ...(exported ? [{ kind: 'submenu' as const, label: t('menu.sub.export'), items: exportItems(exported.label) }] : []),
        { kind: 'action', label: t('menu.reload'), onselect: () => void app.reload() },
        ...actions,
        { kind: 'separator' },
        { kind: 'action', label: t('shell.options'), onselect: () => void openOptions('general') },
      ],
      onopen: () => {
        if (exported) void loadExport();
      },
    },
    {
      id: 'help',
      label: t('menu.help'),
      items: [
        { kind: 'info', label: t('help.keys') },
        { kind: 'info', label: t('shell.f6') },
        { kind: 'separator' },
        { kind: 'action', label: t('menu.versions'), onselect: () => void openOptions('about') },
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

{#snippet areaIcon()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"
    ><path d="M6.5 2.5h5M7.5 2.5v4.7l-4 6.6a1.2 1.2 0 0 0 1 1.7h9a1.2 1.2 0 0 0 1-1.7l-4-6.6V2.5M5.3 11h7.4" /></svg
  >
{/snippet}
{#snippet optionsIcon()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"
    ><path d="M2.5 5.5h7m4 0h2M2.5 12.5h2m4 0h7" /><circle cx="11.5" cy="5.5" r="2" /><circle cx="6.5" cy="12.5" r="2" /></svg
  >
{/snippet}

{#snippet bar()}
  <div class="bar">
    <span class="brand" translate="no"><img src={logo} alt="" width="20" height="20" />{t('app.title')}</span>
    {#if app.phase === 'ready'}
      <MenuBar {menus} label={t('menu.label')} />
    {/if}
    <span class="said" role="status">{said}</span>
    {#if signOut}
      <span class="sign-out-slot"><SignOutButton label={t('session.sign_out')} onsignout={signOut} /></span>
    {/if}
  </div>
{/snippet}

{#if app.phase === 'ready'}
  <Shell {shell} {t} {rail} {railEnd} {bar}>
    {#snippet tabs()}
      <TabStrip label={t('shell.tabs')} tabs={views} current={tab} panel={PANEL} {t} onselect={(to) => show(to.id)} />
    {/snippet}
    {#snippet status()}<StatusBar {fields} />{/snippet}
    <div class="view" {...tabPanel(PANEL, tab)}>
      {@render children()}
    </div>
  </Shell>
  <Palette {app} {t} />
  {@render over?.()}
{:else}
  <header class="alone">{@render bar()}</header>
  <main class="alone">{@render children()}</main>
{/if}

{#if Options && app.phase === 'ready'}
  <Options {app} {t} bind:page={optionsPage} asked={optionsAsked} {versions} {login} />
{/if}
{#if fallback}
  {#await import('./ExportText.svelte') then { default: ExportText }}
    <ExportText text={fallback.text} label={fallback.label} {t} onclose={() => (fallback = null)} />
  {/await}
{/if}

<style>
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 1rem;
    padding: 0.35rem 0.75rem;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 700;
  }
  .sign-out-slot {
    margin-inline-start: auto;
  }
  .said:empty {
    display: none;
  }
  header.alone {
    background: var(--surface);
    border-block-end: 1px solid var(--line);
  }
  main.alone {
    padding: 1rem;
  }
  /* Positioned: what is absolute in a view (hidden labels) scrolls and is clipped with it. */
  :global(.kit-shell-main) {
    position: relative;
  }
  /* The screen of a step is a text of many columns: more than the kit's 21.5rem. */
  :global(.kit-shell) {
    --shell-aside: 32rem;
  }
  .view {
    padding: 1rem;
    max-inline-size: 80rem;
  }
  /* The print of the view: the view alone (and the chosen step), as long as it is, without the frame and what is only
     for the screen (forms, buttons, the filter of the overview); the names of the repositories are buttons that read as
     links and stay. */
  @media print {
    header.alone {
      display: none;
    }
    :global(.kit-shell .kit-shell-frame),
    :global(.kit-shell) {
      display: block;
      block-size: auto;
    }
    :global(.kit-shell .kit-shell-frame > :not(main, [data-surface='aside'])) {
      display: none;
    }
    :global(.kit-shell .kit-shell-main) {
      overflow: visible;
    }
    .view {
      padding: 0;
      max-inline-size: none;
    }
    :global(.kit-shell :is(form, button:not(.link), .filter, .search, details:not([open]))) {
      display: none;
    }
  }
</style>
