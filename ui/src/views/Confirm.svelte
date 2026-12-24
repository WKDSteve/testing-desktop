<script lang="ts">
  // A question before something is done that is not taken back easily, or that nobody on the page asked for: a modal box
  // of the browser (it holds the focus and gives it back to what opened it). The safe answer has the focus, and closing
  // the box in any other way (Esc, the back gesture of a phone) is that answer too.
  let {
    heading,
    what,
    note,
    yes,
    no,
    danger = false,
    onanswer,
  }: {
    heading: string;
    /** What the yes does: read out with the heading as the box opens. */
    what: string;
    note?: string;
    yes: string;
    no: string;
    /** The yes takes something away. */
    danger?: boolean;
    /** Called once, when the box has closed and the focus is back. */
    onanswer: (yes: boolean) => void;
  } = $props();

  const YES = 'yes';
  const id = $props.id();
  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });

  function onClose(): void {
    const answer = dialog?.returnValue ?? '';
    // Esc sets no value, and browsers differ in whether they clear the last one.
    if (dialog) dialog.returnValue = '';
    onanswer(answer === YES);
  }
</script>

<dialog bind:this={dialog} class="confirm" role="alertdialog" aria-labelledby="{id}-heading" aria-describedby="{id}-what" onclose={onClose}>
  <h2 id="{id}-heading">{heading}</h2>
  <p id="{id}-what">{what}</p>
  {#if note}<p class="muted">{note}</p>{/if}
  <form method="dialog" class="answers">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="submit" value="" autofocus>{no}</button>
    <button type="submit" value={YES} class={danger ? 'danger' : 'primary'}>{yes}</button>
  </form>
</dialog>

<style>
  .confirm {
    max-inline-size: min(36rem, calc(100vw - 2rem));
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--bg);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  /* Without both rules a scroll over the backdrop or inside the question scrolls the page behind it. */
  .confirm::backdrop {
    background: var(--backdrop);
    overflow: hidden;
  }
  @supports (overscroll-behavior: contain) {
    .confirm:modal,
    .confirm::backdrop {
      overscroll-behavior: contain;
    }
  }
  h2 {
    margin-block-start: 0;
    overflow-wrap: anywhere;
  }
  p {
    overflow-wrap: anywhere;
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
  .answers button.danger {
    color: var(--bad);
  }
</style>
