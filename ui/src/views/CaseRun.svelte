<script lang="ts">
  // Run the open test case from the editor, through the stepped run of the hub (`sheet-step`, the engine's `testing
  // sheets step` with the path of the case file). Run goes on to the first breakpoint or the end, Step by step waits
  // before each step. Where each step stands is shown in the table (StepTable); this bar holds the commands, one line
  // that says where the run is, and why it failed where no step of the table says it. The run reads the file, so a
  // draft with changes is saved first.
  import { onMount } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { Editor } from '../lib/editor.svelte';
  import { getFormats } from '../lib/format';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';
  import { failuresElsewhere, oneLine, statusText } from '../lib/step';

  let { app, editor, file, t }: { app: App; editor: Editor; file: string; t: (key: Key, params?: Record<string, string | number>) => string } =
    $props();

  const formats = getFormats();
  const run = $derived(app.step);
  // the run the hub holds is one of this case: its state is the table's
  const ours = $derived(run.session !== null && run.key === editor.key && run.sheet === file);
  const other = $derived(run.running && !ours);
  const going = $derived(ours && run.running);
  const paused = $derived(going && run.paused !== null && run.question === null);

  let starting = $state(false);
  // the hub refused the start: why, until the next try
  let refused = $state<string | null>(null);

  onMount(() => {
    // where the run of the hub stands, once: a run of this case that is under way shows in the table
    if (app.step.session === null) void app.readStep();
  });

  async function start(go: boolean): Promise<void> {
    starting = true;
    refused = null;
    try {
      if (!(await app.stepCase(file, editor.breaks, go))) refused = app.stepFailure;
    } finally {
      starting = false;
    }
  }

  const line = $derived.by((): string => {
    if (editor.dirty && !going) return t('editor.run.unsaved');
    if (other) return t('editor.run.busy', { sheet: run.sheet ?? '' });
    if (refused !== null) return t('editor.run.refused', { message: shown(refused) ?? '' });
    if (ours && app.stepStale) return t('step.stale');
    if (ours) return statusText(run, t, (n, digits) => formats().number(n, digits));
    return run.available ? '' : t('step.unavailable');
  });
  // not beside a line that speaks of something else (a draft, a refused start, a state that is out of date)
  const reasons = $derived(ours && !editor.dirty && refused === null && !app.stepStale ? failuresElsewhere(run) : []);
  const tone = $derived(
    refused !== null || (ours && (run.finished?.ok === false || run.exit !== null || run.paused === 'failed'))
      ? 'bad'
      : ours && run.finished?.ok === true
        ? 'ok'
        : 'muted',
  );
</script>

<div class="run" role="group" aria-label={t('editor.run.group')}>
  {#if going}
    <button type="button" disabled={!paused} data-hint={t('hint.form.editor.run_next')} onclick={() => void app.stepNext()}>{t('step.next')}</button>
    <button type="button" disabled={!paused} data-hint={t('hint.form.editor.run_continue')} onclick={() => void app.stepContinue()}>{t('step.continue')}</button>
    <button type="button" onclick={() => void app.stepAbort()}>{t('step.abort')}</button>
    {#if run.question}
      <!-- a question waits for its answer in the panel of the run, with its pictures -->
      <button type="button" class="primary" onclick={() => app.showStep()}>{t('editor.run.show')}</button>
    {/if}
  {:else}
    <button
      type="button"
      disabled={editor.dirty || other || starting || !run.available}
      data-hint={t('hint.form.editor.run')}
      onclick={() => void start(true)}
    >
      {t('editor.run.run')}
    </button>
    <button
      type="button"
      disabled={editor.dirty || other || starting || !run.available}
      data-hint={t('hint.form.editor.run_step')}
      onclick={() => void start(false)}
    >
      {t('editor.run.step')}
    </button>
  {/if}
  <span class={['line', tone]} role="status">{line}</span>
  {#if reasons.length > 0}
    <ul class="reasons" aria-label={t('step.failures')}>
      {#each reasons as reason, i (i)}<li translate="no">{oneLine(reason, 400)}</li>{/each}
    </ul>
  {/if}
</div>

<style>
  .run {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
    margin: 0.5rem 0;
  }
  /* the buttons of CaseFile around it (its scoped style does not reach here): without them the browser's own button
     falls below 4.5:1 in the dark theme */
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    border-color: var(--accent);
  }
  button:disabled {
    opacity: 0.55;
    cursor: default;
  }
  button.primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .line {
    overflow-wrap: anywhere;
  }
  .reasons {
    flex-basis: 100%;
    margin: 0;
    padding-left: 1.25rem;
    font-family: var(--mono);
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .ok {
    color: var(--ok);
  }
</style>
