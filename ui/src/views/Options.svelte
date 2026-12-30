<script lang="ts">
  // The options of the page in one float (`OptionsFloat` of the kit): what the overview shows and what the hub does by
  // itself, and "About", what the app is made of. The page behind it stays usable. It comes with the first opening.
  import OptionsFloat, { type OptionsPage } from 'appkit-ui/OptionsFloat.svelte';
  import VersionsPanel from 'appkit-ui/VersionsPanel.svelte';
  import { untrack } from 'svelte';
  import { floating } from '../lib/floating';
  import type { Key } from '../lib/i18n';
  import '../lib/i18n-versions';
  import type { Reader } from '../lib/reader.svelte';
  import { labelsOf, systemOf, versionsOf } from '../lib/versions';
  import type { VersionsAsked } from '../lib/versionsAsked';
  import type { Login, OptionsPageId } from './Frame.svelte';

  let {
    app,
    t,
    page = $bindable(),
    asked,
    versions,
    login,
  }: {
    app: Reader;
    t: (key: Key, params?: Record<string, string | number>) => string;
    /** The open tab; `null`: the options are closed. */
    page: OptionsPageId | null;
    /** Counts how often they were asked for. */
    asked: number;
    versions: () => Promise<VersionsAsked>;
    login: Login | null;
  } = $props();

  let options: { focus(): void } | undefined = $state();
  // Asked for again while they are open: to the tab that was asked for.
  $effect(() => {
    if (asked > 0) untrack(() => options?.focus());
  });

  // What the engine says of itself is asked each time "About" is opened, not kept: it may have changed.
  let made = $state.raw<VersionsAsked | null>(null);
  $effect(() => {
    if (page !== 'about') return;
    let left = false;
    void untrack(versions).then((answer) => {
      if (!left) made = answer;
    });
    return () => (left = true);
  });

  /** The box shows what the system says afterwards, also when the switch was refused. */
  async function startWithLogin(box: HTMLInputElement): Promise<void> {
    await login?.toggle();
    box.checked = login?.on ?? false;
  }

  const pages = $derived<OptionsPage[]>([
    { id: 'general', label: t('options.general'), content: general },
    { id: 'about', label: t('options.about'), content: about, apart: true },
  ]);
</script>

{#snippet general()}
  <div class="measure">
    <fieldset>
      <legend>{t('menu.sec.appearance')}</legend>
      <label data-hint={t('hint.form.options.only_red')}><input type="checkbox" bind:checked={app.onlyRed} />{t('fleet.only_red')}</label>
    </fieldset>
    {#if login}
      <fieldset>
        <legend>{t('menu.sec.behavior')}</legend>
        <label data-hint={t('hint.form.options.autostart')}
          ><input type="checkbox" checked={login.on} onchange={(e) => void startWithLogin(e.currentTarget)} />{t('menu.autostart')}</label
        >
        {#if login.failed}<p class="bad" role="alert">{t('notice.autostart_failed')}</p>{/if}
      </fieldset>
    {/if}
  </div>
{/snippet}

{#snippet about()}
  <div class="measure about">
    {#if made}
      <VersionsPanel versions={versionsOf(made, __BUILD__, systemOf(navigator), t)} labels={labelsOf(made, t)} level={3} />
    {:else}
      <p role="status">{t('options.reading')}</p>
    {/if}
  </div>
{/snippet}

<OptionsFloat
  bind:this={options}
  open={page !== null}
  title={t('menu.options')}
  {pages}
  bind:current={() => page ?? undefined, (next) => (page = next === 'about' ? 'about' : 'general')}
  {t}
  float={floating}
  onclose={() => (page = null)}
/>

<style>
  /* The float is as wide as its content; its text is never wider than it reads well. */
  .measure {
    max-inline-size: 70ch;
  }
  fieldset {
    display: grid;
    justify-items: start;
    gap: 0.25rem;
    margin: 0 0 1rem;
    padding: 0;
    border: 0;
  }
  legend {
    margin-block-end: 0.25rem;
    padding: 0;
    font-weight: 600;
  }
  /* The kit leaves the copy button of its panel to the page; the colours of the browser fail the contrast in the dark. */
  .about :global(button) {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .bad {
    margin: 0;
    color: var(--bad);
  }
</style>
