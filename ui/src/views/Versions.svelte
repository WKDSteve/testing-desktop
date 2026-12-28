<script lang="ts">
  // The window "Versions": what this app is made of, in the panel of the kit (the same in every app). Loaded when it is
  // first asked for; the data is what the page knew at that moment (lib/versions.ts).
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import VersionsPanel from 'appkit-ui/VersionsPanel.svelte';
  import type { Key } from '../lib/i18n';
  import '../lib/i18n-versions';
  import { labelsOf, systemOf, versionsOf } from '../lib/versions';
  import type { VersionsAsked } from '../lib/versionsAsked';

  let { asked, t, onclose }: { asked: VersionsAsked; t: (key: Key, params?: Record<string, string | number>) => string; onclose: () => void } = $props();

  const id = $props.id();
  let dialog: HTMLDialogElement | undefined = $state();
  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });
</script>

<dialog bind:this={dialog} class="versions" aria-labelledby="{id}-title" use:closeOnBackdrop {onclose}>
  <VersionsPanel versions={versionsOf(asked, __BUILD__, systemOf(navigator), t)} labels={labelsOf(asked, t)} id="{id}-title" />
  <form method="dialog">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="submit" autofocus>{t('versions.close')}</button>
  </form>
</dialog>

<style>
  .versions {
    inline-size: min(40rem, calc(100vw - 2rem));
    max-block-size: calc(100vh - 2rem);
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--bg);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  .versions::backdrop {
    background: var(--backdrop);
    overflow: hidden;
  }
  /* Without it a scroll over the backdrop scrolls the page behind; a browser without it only loses that. */
  @supports (overscroll-behavior: contain) {
    .versions:modal,
    .versions::backdrop {
      overscroll-behavior: contain;
    }
  }
  form {
    display: flex;
    justify-content: flex-end;
    margin-block-start: 0.75rem;
  }
  .versions :global(button) {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  /* A finger needs more room than a pointer. */
  @media (pointer: coarse) {
    .versions :global(button) {
      min-block-size: 48px;
      padding-inline: 1rem;
    }
  }
</style>
