<script lang="ts">
  // The run a link asks for (`testing-desktop open --run`, from hub-desktop): a modal question that names the
  // repository and the file. Only the button "Start the run" starts it; closing the question in any other way (the
  // other button, Esc) drops it. The safe answer has the focus: a link comes from outside the page.
  import type { App } from '../lib/app.svelte';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';

  let { app, name, t }: { app: App; name: string; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const START = 'start';
  const file = $derived(app.runOffer?.file ?? null);
  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });

  function onClose(): void {
    const answer = dialog?.returnValue ?? '';
    // Esc sets no value, and browsers differ in whether they clear the last one.
    if (dialog) dialog.returnValue = '';
    if (answer === START) void app.confirmRunOffer();
    else app.dismissRunOffer();
  }
</script>

<dialog bind:this={dialog} class="run-offer" aria-labelledby="run-offer-heading" aria-describedby="run-offer-what" onclose={onClose}>
  <h2 id="run-offer-heading">{t('offer.heading')}</h2>
  <p id="run-offer-what">
    {file === null ? t('offer.suite', { repo: shown(name) ?? '' }) : t('offer.file', { repo: shown(name) ?? '', file: shown(file) ?? '' })}
  </p>
  <p class="muted">{t('offer.note')}</p>
  <form method="dialog" class="answers">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="submit" value="" class="no" autofocus>{t('offer.no')}</button>
    <button type="submit" value={START} class="primary yes">{t('offer.yes')}</button>
  </form>
</dialog>

<style>
  .run-offer {
    max-inline-size: min(36rem, calc(100vw - 2rem));
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--bg);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  /* Without both rules a scroll over the backdrop or inside the question scrolls the page behind it. */
  .run-offer::backdrop {
    background: var(--backdrop);
    overflow: hidden;
  }
  @supports (overscroll-behavior: contain) {
    .run-offer:modal,
    .run-offer::backdrop {
      overscroll-behavior: contain;
    }
  }
  h2 {
    margin-block-start: 0;
  }
  .muted {
    color: var(--muted);
  }
  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    justify-content: flex-end;
  }
  /* the buttons of the page, not the browser's: its default face misses the contrast in the dark scheme */
  .answers button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .answers button:hover {
    border-color: var(--accent);
  }
  .answers button.primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .answers button.primary:hover {
    background: var(--accent-hover);
  }
</style>
