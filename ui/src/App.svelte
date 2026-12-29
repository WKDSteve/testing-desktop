<script lang="ts">
  // The page on the hub: what the session says while there is no fleet, then the overview or the open repository.
  import type { MenuItem } from 'appkit-ui/MenuBar.svelte';
  import { untrack } from 'svelte';
  // The mark of the app, from assets/icons of this repository (rule APP-11).
  import logo from '../../assets/icons/testing-desktop/testing-desktop-small.svg?url';
  import { placeOf, type Address } from './lib/address';
  import type { App } from './lib/app.svelte';
  import { setFormats } from './lib/format';
  import { DICTIONARIES, langOf, textsOf, type Key } from './lib/i18n';
  import { shown } from './lib/model';
  import { askedOfHub } from './lib/versionsAsked';
  import Detail from './views/Detail.svelte';
  import Frame from './views/Frame.svelte';
  import Machines from './views/Machines.svelte';
  import Overview from './views/Overview.svelte';
  import Release from './views/Release.svelte';
  import RunOffer from './views/RunOffer.svelte';
  import Step from './views/Step.svelte';

  let { app, address, code, languages }: { app: App; address: Address; code: string | null; languages: readonly string[] } = $props();

  const t = $derived(textsOf(langOf(languages)));
  setFormats(() => langOf(languages));

  $effect(() => {
    // untrack: start reads the state it writes; tracked, the effect would start the page again and again.
    untrack(() => void app.start(code));
    return () => app.stop();
  });

  // The address follows the page. Only where the page is counts here, not what going there reads.
  const place = $derived(app.phase === 'ready' ? JSON.stringify(placeOf(app)) : null);
  $effect(() => {
    void place;
    untrack(() => address.follow());
  });

  function onFocus(): void {
    if (app.phase === 'ready') {
      void app.refresh();
      // hub-desktop can switch the start with the login too: the menu shows what is true now.
      void app.readAutostart();
      void app.readGuards();
      if (app.machinesView) void app.readMachines();
    }
  }

  /** The words of what `about` says of GitHub; a word this page does not know says nothing. */
  function ciWord(word: string | null): Key | null {
    const key = `about.ci.${word ?? ''}`;
    return key in DICTIONARIES.en ? (key as Key) : null;
  }

  // The start with the login, the same state as the tile of hub-desktop; only where there is one to switch (a section
  // of the tab Options).
  const login = $derived<MenuItem[]>(
    app.autostart === null
      ? []
      : [
          { kind: 'check', label: t('menu.autostart'), checked: app.autostart, onselect: () => void app.toggleAutostart() },
          ...(app.autostartFailed ? [{ kind: 'info' as const, label: t('notice.autostart_failed') }] : []),
        ],
  );

  const about = $derived<MenuItem[]>(
    app.about
      ? [
          { kind: 'separator' },
          {
            kind: 'info',
            label: app.about.engine
              ? t('about.engine', {
                  version: shown(app.about.engine.version) ?? '?',
                  git: shown(app.about.engine.git) ?? '?',
                  nvim: shown(app.about.engine.nvim) ?? '?',
                })
              : t('about.no_engine'),
          },
          {
            kind: 'info',
            label: t('about.reads', { state: shown(app.about.reads.stateDir) ?? '?', areas: shown(app.about.reads.areas) ?? '?' }),
          },
          {
            kind: 'info',
            label: app.about.reads.tasksVault
              ? t('about.tasks_vault', { origin: shown(app.about.reads.tasksVault) ?? '?' })
              : t('about.no_tasks_vault'),
          },
          ...(ciWord(app.about.ci) ? [{ kind: 'info' as const, label: t(ciWord(app.about.ci) as Key) }] : []),
        ]
      : [],
  );
</script>

<svelte:window onfocus={onFocus} />

<Frame
  {app}
  {t}
  {logo}
  help={about}
  versions={async () => askedOfHub(await app.askAbout(), 'desktop')}
  behavior={login}
  signOut={app.phase !== 'starting' && app.phase !== 'needs_pairing' ? () => app.signOut() : undefined}
>
  {#if app.phase === 'ready'}
    {#if app.machinesView}
      <Machines {app} {t} />
    {:else if app.releaseView}
      <Release {app} {t} />
    {:else if app.stepView}
      <Step {app} {t} />
    {:else if app.editor}
      <!-- the editor of the test cases is a chunk of its own: loaded when it opens, not parsed at every start -->
      {#await import('./views/Editor.svelte')}
        <p class="state" role="status">{t('editor.loading')}</p>
      {:then view}
        <view.default {app} editor={app.editor} {t} />
      {:catch error}
        <p class="state" role="status">{t('editor.failed', { message: String(error) })}</p>
      {/await}
    {:else if app.openKey}
      <Detail {app} {t} />
    {:else}
      <Overview {app} {t} />
    {/if}
    {#if app.runOfferName !== null}
      <!-- a run a link asks for (`testing-desktop open --run`): asked over whatever the page shows -->
      <RunOffer {app} name={app.runOfferName} {t} />
    {:else if app.commits !== null}
      <!-- the commits a link names (`testing-desktop open --commits`): a chunk of its own, loaded with such a link -->
      {#await import('./views/Commits.svelte') then view}
        <view.default {app} commits={app.commits} {t} />
      {:catch error}
        <p class="state" role="status">{t('phase.failed', { message: String(error) })}</p>
      {/await}
    {/if}
  {:else if app.phase === 'needs_pairing'}
    <p class="state" role="status">{app.pairLimited ? t('phase.pair_limited') : app.pairRefused ? t('phase.pair_refused') : t('phase.needs_pairing')}</p>
  {:else if app.phase === 'offline'}
    <p class="state" role="status">{t('phase.offline')}</p>
  {:else if app.phase === 'unavailable'}
    <p class="state" role="status">{t('phase.unavailable', { problem: app.problem ?? '' })}</p>
  {:else if app.phase === 'reading'}
    <p class="state" role="status">{t('phase.reading')}</p>
  {:else if app.phase === 'failed'}
    <p class="state" role="status">{t('phase.failed', { message: app.failure ?? '' })}</p>
  {:else}
    <p class="state" role="status">{t('phase.starting')}</p>
  {/if}
</Frame>

<style>
  .state {
    color: var(--muted);
  }
</style>
