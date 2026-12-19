<script lang="ts">
  // The export the browser would not put on the clipboard: the text shown whole in a modal box, to select and copy by
  // hand (as CopyText does with a command). Esc or the button closes it. Loaded with the export, not at the start.
  import type { Key } from '../lib/i18n';

  let { text, label, t, onclose }: { text: string; label: string; t: (key: Key, params?: Record<string, string | number>) => string; onclose: () => void } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });
</script>

<dialog bind:this={dialog} class="export-text" aria-labelledby="export-text-heading" aria-describedby="export-text-why" {onclose}>
  <h2 id="export-text-heading">{label}</h2>
  <p id="export-text-why">{t('copy.failed')}</p>
  <!-- A long text scrolls in its box, so the keyboard must reach it. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <pre translate="no" tabindex="0" aria-label={label}>{text}</pre>
  <form method="dialog">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="submit" autofocus>{t('export.close')}</button>
  </form>
</dialog>

<style>
  .export-text {
    max-inline-size: min(48rem, calc(100vw - 2rem));
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--bg);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  .export-text::backdrop {
    background: var(--backdrop);
    overflow: hidden;
  }
  /* Without it a scroll over the backdrop scrolls the page behind; a browser without it only loses that. */
  @supports (overscroll-behavior: contain) {
    .export-text:modal,
    .export-text::backdrop {
      overscroll-behavior: contain;
    }
  }
  h2 {
    margin-block-start: 0;
  }
  pre {
    max-block-size: 50vh;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.5rem;
    -webkit-user-select: all;
    user-select: all;
  }
  form {
    display: flex;
    justify-content: flex-end;
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
</style>
