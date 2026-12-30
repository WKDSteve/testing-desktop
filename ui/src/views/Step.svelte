<script lang="ts">
  // A test sheet step by step, as the panel of testing.nvim shows it: the steps of the size that runs with their
  // run and breakpoints, the keys of a debugger (next, continue, until here, abort), and the tile of the chosen
  // step (StepView.svelte). A question of the sheet is a dialog with yes, no and a note. The page never runs a step
  // itself: every key is a command to the hub.
  import type { App } from '../lib/app.svelte';
  import type { Key } from '../lib/i18n';
  import { getFormats } from '../lib/format';
  import { shellOf } from 'appkit-ui/shell';
  import { tick } from 'svelte';
  import { shown } from '../lib/model';
  import { rovingToolbar } from 'appkit-ui/rovingToolbar';
  import { EXPLAIN_KINDS, NOTE_MAX_BYTES, noteProblem, oneLine, sheetTitle, statusText as statusTextOf } from '../lib/step';
  import CopyText from './CopyText.svelte';
  import StepView from './StepView.svelte';

  let { app, t }: { app: App; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const formats = getFormats();

  const run = $derived(app.step);
  const doc = $derived(run.doc);
  const canUntil = $derived(app.stepChosen !== null && app.stepChosen > (run.at ?? 0) && run.paused !== null && !run.question);
  const paused = $derived(run.running && run.paused !== null && !run.question);
  // The run reads a question about a step while it waits: paused, or for an answer.
  const canExplain = $derived(run.running && (run.paused !== null || run.question !== null));

  // Before there is a run there is no step to show beside it (StepView announces the view with its panel).
  const shell = shellOf();
  $effect(() => (doc ? undefined : shell?.show({ id: 'step', label: t('menu.step') })));
  const canBreak = $derived(app.stepChosen !== null && run.running);

  let answer = $state('');
  let note = $state('');
  let noteField: HTMLInputElement | undefined = $state();
  // The button that ends a send leaves the page with the send. A focus on it goes to the button beside it then,
  // not to nowhere.
  let sendButton: HTMLButtonElement | undefined = $state();
  let cancelButton: HTMLButtonElement | undefined = $state();
  $effect.pre(() => {
    if (!app.stepSending && cancelButton && document.activeElement === cancelButton) void tick().then(() => sendButton?.focus());
  });

  let sendingNote = $state(false);
  // An empty note is a problem only after the person tried to send it; the button stays usable while a run is on.
  let noteTried = $state(false);
  const noteTrouble = $derived.by(() => {
    const problem = noteProblem(note);
    return problem === 'empty' && !noteTried ? null : problem;
  });

  // One note at a time; what is typed while it is on its way stays in the field.
  async function onNote(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (sendingNote) return;
    if (noteProblem(note) !== null) {
      noteTried = true;
      noteField?.focus();
      return;
    }
    const sent = note;
    sendingNote = true;
    try {
      if ((await app.stepNote(sent)) && note === sent) note = '';
    } finally {
      sendingNote = false;
    }
  }

  const statusText = (): string => statusTextOf(run, t, (n, digits) => formats().number(n, digits));
  // A start the hub is still working on, and one it refused before there was a run, are said in the one status line
  // (its text changes, so a screen reader reads it), not as the empty state of the view.
  const refusedStart = $derived(app.stepFailure !== null && run.session === null);
  const statusLine = (): string =>
    app.stepStarting !== null
      ? t('step.starting', { sheet: shown(app.stepStarting) ?? '' })
      : refusedStart
        ? t('step.failed', { message: shown(app.stepFailure) ?? '' })
        : statusText();

  function onYes(): void {
    void app.stepAnswer(true, answer);
    answer = '';
  }

  function onNo(): void {
    void app.stepAnswer(false, answer);
    answer = '';
  }

  // The keys of the panel, outside a field: n next, c continue, u until the chosen step, b breakpoint, a abort,
  // y yes. A question takes y and n only through its dialog, where the note is typed.
  /**
   * The question of the run is a popover that stays until it is answered ("manual": no click beside it and no Escape
   * closes it while the run waits). Focus goes to the answer field and back to where it was. A browser without the
   * popover API shows the same element in the flow of the page, as before.
   */
  function asking(node: HTMLElement): { destroy: () => void } {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (typeof node.showPopover === 'function') node.showPopover();
    node.querySelector<HTMLInputElement>('input')?.focus();
    return {
      destroy() {
        if (before?.isConnected) before.focus();
      },
    };
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target !== null && target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], dialog, [popover]') !== null) return;
    if (!run.running) return;
    const actions: Record<string, () => void> = {
      n: () => void app.stepNext(),
      y: () => void app.stepYes(),
      c: () => void app.stepContinue(),
      u: () => void app.stepUntil(),
      b: () => void app.stepToggleBreak(),
      a: () => void app.stepAbort(),
      N: () => noteField?.focus(),
    };
    // N with Shift only: with Caps Lock on, an n would land in the note field instead of running the step
    if (event.key === 'N' && !event.shiftKey) return;
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<section aria-labelledby="step-heading">
  <button type="button" class="back" onclick={() => app.hideStep()}>← {app.openKey ? t('step.back_repo') : t('detail.back')}</button>
  <h1 id="step-heading">{app.stepStarting !== null ? shown(app.stepStarting) : (sheetTitle(doc) ?? shown(run.sheet) ?? t('step.heading'))}</h1>
  <p class="status" class:bad={refusedStart && app.stepStarting === null} role="status">{statusLine()}</p>

  {#if app.stepFailure && !refusedStart}
    <p class="bad" role="alert">{t('step.failed', { message: shown(app.stepFailure) ?? '' })}</p>
  {/if}
  {#if app.stepStale}
    <p class="warn" role="status">{t('step.stale')}</p>
  {/if}
  {#if run.error}
    <p class="warn" role="status">{t('step.error', { message: shown(run.error) ?? '' })}</p>
  {/if}
  {#if run.exit?.detail}
    <pre translate="no">{shown(run.exit.detail)}</pre>
  {/if}

  {#if doc}
    <!-- One stop for Tab; Left, Right, Home and End walk the buttons. What cannot be pressed now is `aria-disabled`, not
         `disabled`: Next is off while its step runs, and the focus must still be on it when the run stands again. -->
    <div class="controls" role="toolbar" aria-label={t('step.controls')} use:rovingToolbar>
      <button type="button" aria-disabled={!paused} onclick={() => paused && void app.stepNext()}>{t('step.next')}</button>
      <button type="button" aria-disabled={!paused} onclick={() => paused && void app.stepContinue()}>{t('step.continue')}</button>
      <button type="button" aria-disabled={!canUntil} onclick={() => canUntil && void app.stepUntil()}>{t('step.until')}</button>
      <button type="button" aria-disabled={!canBreak} onclick={() => canBreak && void app.stepToggleBreak()}>{t('step.break')}</button>
      <button type="button" aria-disabled={!run.running} onclick={() => run.running && void app.stepAbort()}>{t('step.abort')}</button>
      <span class="muted keys">{t('step.keys')}</span>
    </div>

    <form class="controls note" onsubmit={onNote}>
      <label data-hint={t('hint.form.step.note')}>
        {t('step.note_label')}
        <input
          type="text"
          bind:value={note}
          bind:this={noteField}
          oninput={() => (noteTried = false)}
          disabled={!run.running}
          aria-invalid={noteTrouble !== null}
          aria-describedby={noteTrouble !== null ? 'step-note-hint' : undefined}
        />
      </label>
      <button type="submit" disabled={!run.running || sendingNote} aria-busy={sendingNote}>{t('step.note_add')}</button>
      {#if noteTrouble !== null}
        <span id="step-note-hint" class="warn" role="status">{noteTrouble === 'too_long' ? t('step.note_too_long', { max: NOTE_MAX_BYTES }) : t('step.note_empty')}</span>
      {:else if sendingNote}
        <span class="muted" role="status">{t('step.note_sending')}</span>
      {/if}
    </form>

    <StepView
      {run}
      {t}
      chosen={app.stepChosen}
      onChoose={(n) => (app.stepChosen = n)}
      loadPicture={(size, n, kind, signal) => app.stepImage(size, n, kind, signal)}
      onToggleBreak={(n) => void app.stepToggleBreak(n)}
    >
      {#snippet tileExtra(step, mark)}
        {@const request = app.stepExplain && app.stepExplain.n === step.n && app.stepExplain.size === run.size ? app.stepExplain : null}
        <!-- An offer, never a prompt: closed until a person opens it, and nothing is asked before a click. -->
        <details class="explain">
          <summary>{t('explain.heading')}</summary>
          <p class="muted">{t('explain.lead')}</p>
          <div class="controls">
            {#each EXPLAIN_KINDS as kind (kind)}
              <button type="button" disabled={!canExplain || (kind === 'result' && !mark)} onclick={() => void app.stepExplainAsk(step.n, kind)}>
                {t(`explain.kind.${kind}` as Key)}
              </button>
            {/each}
          </div>
          {#if !canExplain}
            <p class="muted">{t('explain.when')}</p>
          {/if}
          {#if app.stepExplainAsked?.n === step.n}
            <p class="muted" role="status">{t('explain.asking')}</p>
          {/if}
          {#if request}
            <h3>{t('explain.request', { n: request.n, question: t(`explain.kind.${request.kind}` as Key) })}</h3>
            {@const target = app.stepTarget}
            {@const sent = app.stepSent && app.stepSent.n === request.n && app.stepSent.kind === request.kind ? app.stepSent : null}
            <p class="target">
              {#if target.state === 'ready'}
                {t('explain.target_ready', { provider: shown(target.provider) ?? '', model: shown(target.model) ?? t('explain.model_default'), cls: shown(target.dataClass) ?? '' })}
              {:else if target.state === 'refused'}
                {t('explain.target_refused', { message: shown(target.message || target.kind) ?? '' })}
              {:else if target.state === 'unknown'}
                {t('explain.target_asking')}
              {:else}
                {t('explain.target')}
              {/if}
            </p>
            <p class="label">{t('explain.prompt')}</p>
            <CopyText text={`${request.system}\n\n${request.prompt}`} label={t('explain.copy_label')} {t} block />
            {#if target.state === 'ready'}
              <!-- Sent on this click only. While the answer is on its way the button stays where the focus is
                   (`aria-disabled`, not `disabled`), and a second click does nothing. -->
              <div class="controls">
                <button bind:this={sendButton} type="button" aria-disabled={app.stepSending || !canExplain} onclick={() => canExplain && void app.stepExplainSend()}>
                  {t('explain.send', { provider: shown(target.provider) ?? '' })}
                </button>
                {#if app.stepSending}
                  <button bind:this={cancelButton} type="button" onclick={() => void app.stepExplainCancel()}>{t('explain.cancel')}</button>
                {/if}
              </div>
            {/if}
            <!-- always on the page, so that a reader hears that the request is on its way and that the answer came -->
            <p class="muted" role="status">{app.stepSending ? t('explain.sending') : sent ? t('explain.answered') : ''}</p>
            {#if app.stepSendProblem !== null}
              <p class="bad" role="alert">{t('explain.send_failed', { message: shown(app.stepSendProblem) ?? '' })}</p>
            {/if}
            {#if sent}
              {@const title = t('explain.answer', { provider: shown(sent.provider) ?? '' })}
              <h3>{title}</h3>
              <p class="muted">{t('explain.answer_note')}</p>
              <CopyText text={sent.text} label={title} {t} block />
            {/if}
          {/if}
        </details>
      {/snippet}
    </StepView>
  {/if}

  {#if run.question}
    <div class="question" popover="manual" use:asking role="dialog" aria-modal="false" aria-labelledby="step-question">
      <h2 id="step-question">{t('step.question')}</h2>
      <p class="ask">{shown(run.question.text)}</p>
      <label data-hint={t('hint.form.step.answer')}>
        {t('step.answer_text')}
        <input type="text" maxlength="400" bind:value={answer} />
      </label>
      <div class="controls">
        <button type="button" onclick={onYes}>{t('step.yes')}</button>
        <button type="button" onclick={onNo}>{t('step.no')}</button>
      </div>
    </div>
  {/if}
</section>

<style>
  .back {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    font: inherit;
  }
  h1 {
    font-size: 1.25rem;
    margin: 0.5rem 0;
  }
  h2 {
    font-size: 1rem;
    margin: 1rem 0 0.5rem;
  }
  .status {
    margin: 0 0 0.5rem;
  }
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .warn {
    color: var(--warn);
  }
  pre {
    font-family: var(--mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--surface-2);
    border-radius: var(--radius);
    padding: 0.5rem;
    margin: 0.25rem 0;
    max-height: 30rem;
    overflow: auto;
  }
  .controls button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .controls button:hover:not(:disabled, [aria-disabled='true']) {
    border-color: var(--accent);
  }
  .controls button:is(:disabled, [aria-disabled='true']) {
    color: var(--muted);
    cursor: default;
  }
  .controls {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    align-items: center;
    margin: 0.5rem 0;
  }
  .keys {
    font-size: 0.85em;
  }
  .explain {
    margin-top: 0.75rem;
    border-top: 1px solid var(--line);
    padding-top: 0.5rem;
  }
  .explain summary {
    cursor: pointer;
    color: var(--accent);
  }
  .explain h3 {
    font-size: 0.95rem;
    margin: 0.75rem 0 0.25rem;
  }
  .target {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.4rem 0.6rem;
    margin: 0.25rem 0;
  }
  .label {
    margin: 0.4rem 0 0;
    color: var(--muted);
    font-size: 0.85em;
  }
  .question {
    border: 1px solid var(--accent);
    border-radius: var(--radius);
    padding: 0.75rem 1rem;
    background: var(--surface);
    color: var(--text);
  }
  /* In the top layer, centred; the browser's own popover rules centre it with margin auto */
  /* biome-ignore lint/suspicious/useBaseline: the @supports test is the feature detection; the rule after it only matches where :popover-open exists */
  @supports selector(:popover-open) {
    /* biome-ignore lint/suspicious/useBaseline: inside the @supports above */
    .question:popover-open {
      margin: auto;
      width: min(32rem, calc(100vw - 2rem));
      box-shadow: var(--shadow);
    }
  }
  /* Without the popover API the element stays in the flow of the page, as before */
  /* biome-ignore lint/suspicious/useBaseline: the feature detection itself */
  @supports not selector(:popover-open) {
    .question {
      margin-top: 1rem;
    }
  }
  .question label {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .question input {
    flex: 1;
  }
</style>
