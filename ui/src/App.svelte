<script lang="ts">
  // The page on the hub: what the session says while there is no fleet, then the overview or the open repository.
  import type { StatusField } from 'appkit-ui/shell';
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
  import Frame, { type Login } from './views/Frame.svelte';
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
      // hub-desktop can switch the start with the login too: the options show what is true now.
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

  const login = $derived<Login | null>(
    app.autostart === null ? null : { on: app.autostart, failed: app.autostartFailed, toggle: () => app.toggleAutostart() },
  );

  // Until the stream was open once the page is still connecting, not cut off.
  let wasLive = $state(false);
  $effect(() => {
    if (app.stream.connection === 'live') wasLive = true;
  });
  const connection = $derived(app.stream.connection === 'live' || wasLive ? app.stream.connection : 'starting');
  const TONES = { starting: 'busy', live: 'ok', reconnecting: 'busy', offline: 'error' } as const;
  const engine = $derived(app.about?.engine ?? null);
  const status = $derived<StatusField[]>([
    {
      id: 'hub',
      label: t('status.hub'),
      text: t(`status.hub.${connection}`),
      tone: TONES[connection],
      ...(connection === 'offline' ? { say: `${t('status.hub')}: ${t('status.hub.offline')}` } : {}),
    },
    ...(app.about
      ? [
          {
            id: 'engine',
            label: t('status.engine'),
            text: engine ? `testing.nvim ${shown(engine.version) ?? '?'}` : t('about.no_engine'),
            hint: t('status.engine.hint'),
            popover: about,
            ...(engine ? {} : { tone: 'warn' as const }),
          },
        ]
      : []),
  ]);
</script>

<svelte:window onfocus={onFocus} />

{#snippet about()}
  {#if app.about}
    {@const { reads, ci } = app.about}
    <div class="about">
      <p>
        {engine
          ? t('about.engine', { version: shown(engine.version) ?? '?', git: shown(engine.git) ?? '?', nvim: shown(engine.nvim) ?? '?' })
          : t('about.no_engine')}
      </p>
      <p>{t('about.reads', { state: shown(reads.stateDir) ?? '?', areas: shown(reads.areas) ?? '?' })}</p>
      <p>{reads.tasksVault ? t('about.tasks_vault', { origin: shown(reads.tasksVault) ?? '?' }) : t('about.no_tasks_vault')}</p>
      {#if ciWord(ci)}<p>{t(ciWord(ci) as Key)}</p>{/if}
    </div>
  {/if}
{/snippet}

{#snippet over()}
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
{/snippet}

<Frame
  {app}
  {t}
  {logo}
  {status}
  versions={async () => askedOfHub(await app.askAbout(), 'desktop')}
  {login}
  {over}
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
  .about p {
    max-inline-size: 32rem;
    margin: 0.25rem 0;
    overflow-wrap: anywhere;
  }
</style>
