<script lang="ts">
  // The file that is open in the editor: a test case as the table of its steps, a run list as the cases it runs. What
  // the core says is wrong with the draft is marked before it is saved; Save writes it through the core.
  import { casesOf, kindOf, type LastResult, type Loaded } from '../lib/editor';
  import type { Editor } from '../lib/editor.svelte';
  import { getFormats } from '../lib/format';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';
  import type { App } from '../lib/app.svelte';
  import { statusOf, marksOf, type StepStatus } from '../lib/step';
  import type { CaseResult } from '../lib/run';
  import CaseRun from './CaseRun.svelte';
  import ModuleTable from './ModuleTable.svelte';
  import StepTable from './StepTable.svelte';

  // `app`: the hub, which runs a case and a list; null in the web variant, which has no hub and runs nothing
  let { app, editor, loaded, t }: { app: App | null; editor: Editor; loaded: Loaded; t: (key: Key, params?: Record<string, string | number>) => string } =
    $props();

  // `loaded?.`: while the file goes (deleted, renamed) the props are read once more before this view goes away
  const kind = $derived(kindOf(loaded?.file ?? '')?.kind ?? 'case');
  const doc = $derived(editor.draft);
  const title = $derived(typeof doc?.['title'] === 'string' ? doc['title'] : '');
  const problems = $derived(editor.checked.problems);
  const refused = $derived(editor.checked.refused);

  // The run the hub holds, when it is one of this file: where each step of the table stands, and why a red one failed.
  const ours = $derived(app !== null && app.step.session !== null && app.step.key === editor.key && app.step.sheet === loaded?.file);
  function runOf(n: number): { status: StepStatus; failure: string | null } | null {
    if (!ours || app === null) return null;
    const mark = marksOf(app.step)[n];
    return { status: statusOf(app.step, n), failure: mark?.failure ?? mark?.reason ?? null };
  }
  // A breakpoint set or taken away while the run of this file is under way goes to it as well.
  function onBreak(n: number, on: boolean): void {
    if (ours && app?.step.running) void app.stepCommand({ command: on ? 'break' : 'clear', n });
  }

  // The last run of an execution list of this repository, when the hub holds one: how each case of it ended.
  const listRun = $derived(app?.run?.what === 'list' && app.run.key === editor.key ? app.run : null);
  // this list's run, for the view of a list
  const ownRun = $derived(listRun?.list === loaded?.file ? listRun : null);
  let listStarting = $state(false);
  // why the last start of this view was refused, until the next start
  let refusedStart = $state<{ file: string; message: string } | null>(null);
  const listRefused = $derived(refusedStart?.file === loaded?.file ? refusedStart.message : null);
  const formats = getFormats();
  // The result of a case in the list: from this list's run the hub holds, else the last one the engine kept (any run
  // of the case, kept over a restart of the hub); `kept` says which, for the time shown with it.
  const resultOf = (id: string): { status: CaseResult; kept: LastResult | null } | null => {
    if (ownRun?.cases) {
      const status = ownRun.cases.find((c) => c.id === id)?.status;
      return status ? { status, kept: null } : null;
    }
    const kept = editor.lastById(id);
    return kept ? { status: kept.status, kept } : null;
  };
  // a column of results: with this list's run, or when the engine kept a result of one of its cases
  const showResults = $derived(ownRun?.cases != null || casesOf(doc).some((id) => editor.lastById(id) !== null));
  // the last result the engine kept of the open case, when the hub holds no run of a list with it
  const kept = $derived(loaded ? editor.lastOf(loaded.file) : null);
  const durationText = (ms: number): string =>
    ms < 1000 ? t('editor.duration.ms', { n: formats().number(ms, 0) }) : t('editor.duration.s', { n: formats().number(ms / 1000, 1) });
  // a case of the open file in the last run of a list: how it ended there
  const caseInList = $derived.by((): { list: string; status: CaseResult } | null => {
    const id = typeof doc?.['id'] === 'string' ? doc['id'] : null;
    const found = id !== null ? listRun?.cases?.find((c) => c.id === id) : undefined;
    return found && listRun?.list ? { list: listRun.list, status: found.status } : null;
  });
  const listLine = $derived.by((): { text: string; tone: string } | null => {
    if (listStarting) return { text: t('editor.list.run.running'), tone: 'muted' };
    if (app?.run?.running && !ownRun) return { text: t('editor.list.run.busy'), tone: 'muted' };
    if (ownRun?.running) return { text: t('editor.list.run.running'), tone: 'muted' };
    if (listRefused !== null) return { text: t('editor.list.run.refused', { message: shown(listRefused) ?? '' }), tone: 'bad' };
    if (ownRun?.verdict) {
      return { text: t('editor.list.run.ended', { verdict: t(`run.verdict.${ownRun.verdict}` as Key) }), tone: ownRun.verdict === 'green' ? 'ok' : 'bad' };
    }
    return null;
  });
  async function runList(): Promise<void> {
    if (!loaded || !app) return;
    listStarting = true;
    const file = loaded.file;
    refusedStart = null;
    try {
      if (!(await app.runList(file))) refusedStart = { file, message: app.runFailure ?? '' };
    } finally {
      listStarting = false;
    }
  }

  // The open case written as a hand-written sheet by the engine: what came of it, until another file is opened.
  const canSheet = $derived(kind === 'case' && typeof editor.source.caseSheet === 'function');
  let sheetBusy = $state(false);
  let sheetSaid = $state<{ file: string; text: string; tone: string } | null>(null);
  async function writeSheet(): Promise<void> {
    if (!loaded || sheetBusy) return;
    const file = loaded.file;
    sheetBusy = true;
    sheetSaid = null;
    try {
      const got = await editor.asSheet();
      if ('sheet' in got) sheetSaid = { file, text: t('editor.sheet.written', { sheet: got.sheet }), tone: 'ok' };
      else if (got.error.code === 'changed') sheetSaid = { file, text: t('editor.sheet.changed'), tone: 'bad' };
      else sheetSaid = { file, text: t('editor.sheet.refused', { message: shown(got.error.message) ?? '' }), tone: 'bad' };
    } finally {
      sheetBusy = false;
    }
  }

  const checkText = $derived.by((): string => {
    if (refused) return t('editor.check.refused', { message: shown(refused.message) ?? '' });
    return problems.length > 0 ? t('editor.check.problems', { n: problems.length }) : t('editor.check.clean');
  });
</script>

<article class="file" aria-labelledby="case-file-heading">
  <h2 id="case-file-heading">
    <span class="kind">{t(`editor.kind.${kind}` as Key)}</span>
    <span translate="no">{loaded?.file}</span>
  </h2>
  {#if loaded?.refused && !doc}
    <p class="bad" role="alert">{t('editor.refused', { message: shown(loaded.refused.message) ?? '' })}</p>
  {:else if doc}
    {#if kind !== 'list'}
      <div class="bar">
        <button type="button" class="primary" disabled={!editor.dirty} onclick={() => void editor.save()}>{t('editor.save')}</button>
        <button type="button" disabled={!editor.dirty} onclick={() => void editor.discard()}>{t('editor.discard')}</button>
        <span class={editor.dirty ? 'warn' : 'muted'}>{editor.dirty ? t('editor.state.unsaved') : t('editor.state.saved')}</span>
        <span class={problems.length > 0 || refused ? 'bad' : 'muted'} role="status">{checkText}</span>
        {#if canSheet}
          <button type="button" class="end" disabled={editor.dirty || sheetBusy} data-hint={t('hint.form.editor.sheet')} onclick={() => void writeSheet()}>{t('editor.sheet.write')}</button>
        {/if}
      </div>
      {#if canSheet}
        <p class={['sheet', sheetSaid?.file === loaded?.file ? sheetSaid?.tone : '']} role="status">{sheetSaid?.file === loaded?.file ? sheetSaid?.text : ''}</p>
      {/if}
    {/if}
    {#if kind === 'case' && loaded && editor.unreadableStep !== null}
      <!-- a step that is no object: the table cannot show the steps, the core says what is wrong -->
      <p class="bad" role="alert">{t('editor.steps.unreadable', { n: editor.unreadableStep })}</p>
      {@render problemList()}
    {:else if kind === 'case' && loaded}
      {#if app}<CaseRun {app} {editor} file={loaded.file} {t} />{/if}
      {#if caseInList}
        <p class="muted">
          {t('editor.case.last_in_list', { list: caseInList.list, result: t(`editor.list.result.${caseInList.status}` as Key) })}
        </p>
      {:else if kept}
        <p class="kept">
          <span class={['result', kept.status]}>
            {t('editor.case.last_run', {
              result: t(`editor.list.result.${kept.status}` as Key),
              when: formats().moment(kept.ts),
              duration: durationText(kept.durationMs),
            })}
          </span>
          {#if kept.message}<span class="message" translate="no">{shown(kept.message)}</span>{/if}
        </p>
      {/if}
      <StepTable {editor} run={runOf} onbreak={onBreak} {t} />
    {:else if kind === 'module'}
      <ModuleTable {editor} {t} />
    {:else}
      {#if title}<p class="title">{title}</p>{/if}
      <h3>{t('editor.list.cases')}</h3>
      {#if casesOf(doc).length === 0}
        <p class="muted">{t('editor.list.empty')}</p>
      {:else}
        {#if app}
          <div class="bar" role="group" aria-label={t('editor.list.run.group')}>
            <button
              type="button"
              class="primary"
              disabled={listStarting || app.run?.running === true || !app.hasStep}
              data-hint={t('hint.form.editor.list.run')}
              onclick={() => void runList()}>{t('editor.list.run')}</button
            >
            <span class={listLine?.tone ?? 'muted'} role="status">{listLine?.text ?? ''}</span>
          </div>
        {/if}
        <ol class="cases">
          {#each casesOf(doc) as id, i (`${i}:${id}`)}
            {@const result = resultOf(id)}
            <li>
              <span translate="no">{id}</span>
              {#if showResults}
                <span class={['result', result?.status ?? 'none']}>{t(`editor.list.result.${result?.status ?? 'none'}` as Key)}</span>
                {#if result?.kept}<span class="muted when">{formats().moment(result.kept.ts)}</span>{/if}
              {/if}
            </li>
          {/each}
        </ol>
      {/if}
      {@render problemList()}
    {/if}
  {/if}
</article>

{#snippet problemList()}
  {#if problems.length > 0}
    <ul class="problems">
      {#each problems as p, i (i)}
        <li><code translate="no">{p.at || loaded?.file}</code> {shown(p.message)}</li>
      {/each}
    </ul>
  {/if}
{/snippet}

<style>
  h2 {
    font-size: 1.1rem;
    margin: 0 0 0.5rem;
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    flex-wrap: wrap;
  }
  h3 {
    font-size: 1rem;
    margin: 0.75rem 0 0.25rem;
  }
  .kind {
    color: var(--muted);
    font-weight: normal;
  }
  .title {
    margin: 0.25rem 0;
    font-weight: 600;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
    margin: 0.25rem 0 0.5rem;
  }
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
  .end {
    margin-inline-start: auto;
  }
  .sheet {
    margin: 0;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .sheet:not(:empty) {
    margin-block-end: 0.5rem;
  }
  .muted {
    color: var(--muted);
  }
  .ok {
    color: var(--ok);
  }
  .result {
    margin-inline-start: 0.5rem;
    font-size: 0.9em;
  }
  .result.pass {
    color: var(--ok);
  }
  .result.fail {
    color: var(--bad);
  }
  .result.skip,
  .result.none {
    color: var(--muted);
  }
  .kept {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    margin: 0.25rem 0;
  }
  .kept .result {
    margin-inline-start: 0;
    font-size: inherit;
  }
  .kept .message {
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .when {
    font-size: 0.85em;
  }
  .warn {
    color: var(--warn);
  }
  .bad,
  .problems li {
    color: var(--bad);
  }
</style>
