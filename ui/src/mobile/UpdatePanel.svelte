<script lang="ts">
  // "About this app" on the phone: the installed version, whether to look for a newer one by itself (off until it is
  // switched on), and the steps of an update, each by a tap. The one button changes its words with the step and stays
  // where it is, so the focus is never lost.
  import type { textsOf } from '../lib/i18n';
  import type { UpdateModel } from './update.svelte';

  let { update, t, lang, heading = $bindable() }: { update: UpdateModel; t: ReturnType<typeof textsOf>; lang: string; heading?: HTMLElement | undefined } = $props();

  const id = $props.id();
  const info = $derived(update.info);
  const found = $derived(info?.found ?? null);

  function megabytes(bytes: number): string {
    return new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(bytes / 1_000_000);
  }

  async function setAuto(box: HTMLInputElement): Promise<void> {
    await update.setAuto(box.checked);
    // the box shows what is kept, also when that failed
    box.checked = update.info?.auto ?? false;
  }

  const BUTTON = {
    load: 'mobile.update.load',
    stop: 'mobile.update.stop',
    allow: 'mobile.update.allow',
    install: 'mobile.update.install',
  } as const;
</script>

{#if info}
  <h2 id="{id}-h" tabindex="-1" bind:this={heading}>{t('mobile.update.heading')}</h2>
  <p>
    {info.build === null
      ? t('mobile.update.version', { version: info.version })
      : t('mobile.update.version_build', { version: info.version, build: String(info.build) })}
  </p>
  {#if info.supported}
    <label class="switch" data-hint={t('hint.form.mobile.update')}>
      <input type="checkbox" checked={info.auto} onchange={(e) => void setAuto(e.currentTarget)} />
      {t('mobile.update.auto')}
    </label>
    {#if found}
      <p>
        {t('mobile.update.found', {
          version: found.version ?? '',
          build: String(found.build ?? ''),
          size: megabytes(found.bytes),
        })}
      </p>
      {#if info.loading}
        <label class="load" for="{id}-load">
          {t('mobile.update.loading', { seen: megabytes(info.seen), size: megabytes(found.bytes) })}
        </label>
        <progress id="{id}-load" max={found.bytes} value={info.seen}></progress>
      {/if}
      {#if update.step === 'install'}<p>{t('mobile.update.before_install')}</p>{/if}
      {#if update.step}
        <button type="button" class="big primary" onclick={() => void update.next()}>{t(BUTTON[update.step])}</button>
      {/if}
    {/if}
    {#if !info.loading}
      <button type="button" class="big" aria-busy={update.looking} onclick={() => void update.look()}>{t('mobile.update.look')}</button>
    {/if}
    <p class="said" class:problem={update.problem !== null} role="status">
      {update.problem !== null
        ? t(update.problem)
        : update.looking
          ? t('mobile.update.looking')
          : update.outcome !== null
            ? t(update.outcome)
            : ''}
    </p>
  {/if}
{/if}

<style>
  .switch,
  .load {
    display: block;
    margin-block: 0.75rem;
  }
  .switch input {
    min-inline-size: 24px;
    min-block-size: 24px;
    margin-inline-end: 0.5rem;
  }
  progress {
    display: block;
    inline-size: 100%;
  }
  @supports (accent-color: auto) {
    progress {
      accent-color: var(--accent);
    }
  }
  .big {
    display: block;
    inline-size: 100%;
    min-block-size: 48px;
    margin-block: 0.5rem;
  }
  .primary {
    background: var(--accent);
    color: var(--accent-text);
  }
  .said:empty {
    margin: 0;
  }
  .problem {
    color: var(--bad);
  }
</style>
