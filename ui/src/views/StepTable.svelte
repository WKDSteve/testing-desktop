<script lang="ts">
  // The steps of the open test case as a table: per row the action (from the catalog of the case's engine), its target
  // or expression, the value, the further fields and the note, and buttons to move or take out the row. What the core
  // says is wrong is marked at its cell before anything is saved; Save writes the draft through the core.
  import type { Editor } from '../lib/editor.svelte';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';
  import { actionOf, keptBefore, moreFields, newStep, problemsAt, specOf, targetsOf, withAction, withField, type FieldSpec, type Use } from '../lib/steps';
  import { moduleActions, stepForSlot, tableRows, type TableRow } from '../lib/modules';
  import type { StepStatus } from '../lib/step';
  import { caseEngines, HEAD_FIELDS, problemsOfField } from '../lib/head';
  import FieldInput from './FieldInput.svelte';
  import HeadFields from './HeadFields.svelte';

  let {
    editor,
    run = () => null,
    onbreak = () => {},
    t,
  }: {
    editor: Editor;
    /** Where step `n` stands in a run of this case, and why it failed; `null` without such a run. */
    run?: (n: number) => { status: StepStatus; failure: string | null } | null;
    /** A breakpoint was set (`on`) or taken away on step `n`. */
    onbreak?: (n: number, on: boolean) => void;
    t: (key: Key, params?: Record<string, string | number>) => string;
  } = $props();

  const catalog = $derived(editor.catalog);
  const steps = $derived(editor.steps);
  const problems = $derived(editor.checked.problems);
  const engine = $derived(typeof editor.draft?.['engine'] === 'string' ? editor.draft['engine'] : '');
  const actions = $derived(catalog?.steps.map((s) => s.action) ?? []);
  let adding = $state('');
  const addAction = $derived(actions.includes(adding) ? adding : (actions[0] ?? ''));

  // the targets of the modules of the case's engine: what a target field offers besides a selector of its own
  const uses = $derived.by((): Use[] => {
    const out: Use[] = [];
    for (const [id, loaded] of Object.entries(editor.modules)) {
      if (loaded.doc?.['engine'] !== engine) continue;
      for (const [target] of targetsOf(loaded.doc)) out.push({ module: id, target });
    }
    return out.sort((a, b) => (a.module + a.target < b.module + b.target ? -1 : 1));
  });

  const messages = (n: number, field: string | null): string[] => problemsAt(problems, n, field).map((p) => shown(p.message) ?? '');

  /** Problems of a step that no cell of the row shows: the step as a whole, or a field the action does not have. */
  function rowMessages(n: number, shownFields: readonly string[]): string[] {
    return problems
      .filter((p) => p.step === n && (p.field === null || !shownFields.includes(p.field)))
      .map((p) => (p.field ? `${p.field}: ${shown(p.message) ?? ''}` : (shown(p.message) ?? '')));
  }

  function setAction(i: number, step: Record<string, unknown>, to: string): void {
    editor.setStep(i, withAction(step, actionOf(step, catalog), to, catalog));
  }

  function setField(i: number, step: Record<string, unknown>, name: string, value: unknown): void {
    editor.setStep(i, withField(step, name, value));
  }

  function add(): void {
    if (!addAction) return;
    editor.insertSteps(steps.length, [newStep(addAction, catalog)]);
  }

  // the rows: the steps, a head over each module step and the targets of the module no step of it uses yet
  const rows = $derived(tableRows(steps, catalog, editor.targets));
  // the catalog and the modules of the file are still being read
  const reading = $derived(editor.preparing !== null);
  const keyed = $derived(
    rows.map((row, r): { row: TableRow; key: string } => {
      if (row.kind === 'step') return { row, key: `s:${editor.stepKeys[row.index] ?? row.index}` };
      if (row.kind === 'slot') return { row, key: `x:${row.module}:${row.target}:${row.at}` };
      const next = rows[r + 1];
      return { row, key: `h:${next?.kind === 'step' ? (editor.stepKeys[next.index] ?? r) : r}` };
    }),
  );
  const slotActions = $derived(moduleActions(catalog));

  // A module dragged from the tree onto the table: a module step before the row it is dropped on, or at the end.
  const DRAG_MODULE = 'application/x-testing-module';
  let dropping = $state(false);

  function onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes(DRAG_MODULE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    dropping = true;
  }

  function onDrop(event: DragEvent): void {
    dropping = false;
    const id = event.dataTransfer?.getData(DRAG_MODULE);
    if (!id) return;
    event.preventDefault();
    const row = (event.target instanceof Element ? event.target : null)?.closest('tr[data-at]');
    const at = row ? Number(row.getAttribute('data-at')) : undefined;
    void editor.insertModule(id, Number.isInteger(at) ? at : undefined);
  }

  const headProblems = $derived(problems.filter((p) => p.step === null));
  // the problems of the head no field below shows (the further fields show their own)
  const listedHead = $derived(headProblems.filter((p) => !HEAD_FIELDS.some((f) => problemsOfField([p], f.name).length > 0)));
  const engines = $derived(caseEngines(catalog));
  const valueField = (fields: readonly FieldSpec[]): FieldSpec | undefined => fields.find((f) => f.name === 'value');
  const NOTE: FieldSpec = { name: 'note', type: 'string', summary: null, required: false, min: null, max: null, values: [] };
</script>

<div class="head">
  <label data-hint={t('hint.form.editor.title')}>
    {t('editor.form.title')}
    <input
      value={typeof editor.draft?.['title'] === 'string' ? editor.draft['title'] : ''}
      autocomplete="off"
      aria-invalid={headProblems.some((p) => p.field === 'title')}
      oninput={(e) => editor.setHead('title', e.currentTarget.value)}
    />
  </label>
  <label data-hint={t('hint.form.editor.engine')}>
    {t('editor.form.engine')}
    <select value={engine} aria-invalid={headProblems.some((p) => p.field === 'engine')} onchange={(e) => editor.setHead('engine', e.currentTarget.value)}>
      {#each engines as e (e)}<option value={e}>{e}</option>{/each}
    </select>
  </label>
</div>
{#key editor.reads}
  <HeadFields {editor} {t} />
{/key}
{#if listedHead.length > 0}
  <ul class="problems">
    {#each listedHead as p, i (i)}<li><code translate="no">{p.at || '—'}</code> {shown(p.message)}</li>{/each}
  </ul>
{/if}

<div class={["scroll", { dropping }]} role="group" aria-label={t('editor.steps.caption', { n: steps.length })} ondragover={onDragOver} ondragleave={() => (dropping = false)} ondrop={onDrop}>
  <table class="steps">
    <caption>{t('editor.steps.caption', { n: steps.length })}</caption>
    <thead>
      <tr>
        <th scope="col">#</th>
        <th scope="col">{t('editor.col.action')}</th>
        <th scope="col">{t('editor.col.target')}</th>
        <th scope="col">{t('editor.col.value')}</th>
        <th scope="col">{t('editor.col.more')}</th>
        <th scope="col">{t('editor.col.note')}</th>
        <th scope="col"><span class="sr">{t('editor.col.row')}</span></th>
      </tr>
    </thead>
    <tbody>
      {#each keyed as { row, key } (key)}
        {#if row.kind === 'head'}
          <tr class="group">
            <!-- a module not read yet is not missing: it is named until the modules are read -->
            <th colspan="7" scope="colgroup" class={{ bad: !row.known && !reading }} translate="no">
              {row.known || reading ? t('editor.group.head', { module: row.module }) : t('editor.group.missing', { module: row.module })}
            </th>
          </tr>
        {:else if row.kind === 'slot'}
          <tr class="slot used" data-at={row.at}>
            <th scope="row"><span class="sr" translate="no">{row.target}</span><span aria-hidden="true">·</span></th>
            <td>
              <select
                aria-label={t('editor.slot.action', { target: row.target, module: row.module })}
                data-hint={t('hint.form.editor.slot')}
                value=""
                onchange={(e) => e.currentTarget.value && editor.insertSteps(row.at, [stepForSlot(e.currentTarget.value, row.module, row.target, catalog)])}
              >
                <option value="">{t('editor.slot.none')}</option>
                {#each slotActions as a (a)}<option value={a}>{a}</option>{/each}
              </select>
            </td>
            <td colspan="5"><span class="use" translate="no">{row.module} › {row.target}</span></td>
          </tr>
        {:else}
          {@const i = row.index}
          {@const step = steps[i] as Record<string, unknown>}
          {@const n = i + 1}
          {@const kept = keptBefore(steps, i)}
          {@const action = actionOf(step, catalog)}
          {@const spec = specOf(catalog, action)}
          {@const main = spec?.fields.find((f) => f.name === action)}
          {@const val = spec ? valueField(spec.fields) : undefined}
          {@const more = moreFields(spec)}
          {@const own = [action ?? '', 'value', 'note', ...more.map((f) => f.name)]}
          {@const rowProblems = rowMessages(n, own)}
        {@const state = run(n)}
          <tr
            data-at={i}
            class={[{ bad: problemsAt(problems, n, null).length > 0 || rowProblems.length > 0, used: row.module !== null }, state && `run-${state.status}`]}
          >
            <th scope="row">
              {n}
              {#if state && state.status !== 'pending'}<span class="run-state">{t(`step.state.${state.status}` as Key)}</span>{/if}
            </th>
            <td>
              <select
                aria-label={t('editor.cell.action', { n })}
                data-hint={t('hint.form.editor.action')}
                value={action ?? ''}
                aria-invalid={!spec}
                onchange={(e) => setAction(i, step, e.currentTarget.value)}
              >
                {#if !spec}<option value={action ?? ''}>{action ?? '—'}</option>{/if}
                {#each actions as a (a)}<option value={a}>{a}</option>{/each}
              </select>
              {#if rowProblems.length > 0}
                <ul class="cell-problems">
                  {#each rowProblems as m, k (k)}<li>{m}</li>{/each}
                </ul>
              {/if}
              {#if state?.status === 'fail' && state.failure}<p class="run-failure" translate="no">{state.failure}</p>{/if}
            </td>
            <td>
              {#if main && action}
                <FieldInput
                  field={main}
                  value={step[action]}
                  label={t('editor.cell.target', { n })}
                  problems={messages(n, action)}
                  {uses}
                  {kept}
                  onchange={(v) => setField(i, step, action, v)}
                  {t}
                />
              {:else if action}
                <code translate="no">{JSON.stringify(step[action])}</code>
              {/if}
            </td>
            <td>
              {#if val}
                <FieldInput field={val} value={step['value']} label={t('editor.cell.value', { n })} problems={messages(n, 'value')} {kept} onchange={(v) => setField(i, step, 'value', v)} {t} />
              {:else}
                <span class="muted" aria-hidden="true">—</span>
              {/if}
            </td>
            <td>
              {#if more.length > 0}
                <details open={more.some((f) => step[f.name] !== undefined || messages(n, f.name).length > 0) || undefined}>
                  <summary>{t('editor.more', { n: more.filter((f) => step[f.name] !== undefined).length, of: more.length })}</summary>
                  {#each more as f (f.name)}
                    <div class="more">
                      <span class="name" translate="no">{f.name}{f.required ? ' *' : ''}</span>
                      <FieldInput field={f} value={step[f.name]} label={t('editor.cell.field', { field: f.name, n })} problems={messages(n, f.name)} {kept} onchange={(v) => setField(i, step, f.name, v)} {t} />
                    </div>
                  {/each}
                </details>
              {/if}
            </td>
            <td>
              <FieldInput field={NOTE} value={step['note']} label={t('editor.cell.note', { n })} problems={messages(n, 'note')} onchange={(v) => setField(i, step, 'note', v === '' ? undefined : v)} {t} />
            </td>
            <td class="row-tools">
              <button
                type="button"
                class="break"
                aria-label={t('step.break_on', { n })}
                aria-pressed={editor.hasBreak(i)}
                data-hint={t('hint.form.editor.break')}
                onclick={() => {
                  const on = editor.toggleBreak(i);
                  if (on !== null) onbreak(n, on);
                }}><span aria-hidden="true">●</span></button
              >
              <button type="button" aria-label={t('editor.row.up', { n })} disabled={i === 0} onclick={() => editor.moveStep(i, i - 1)}>↑</button>
              <button type="button" aria-label={t('editor.row.down', { n })} disabled={i === steps.length - 1} onclick={() => editor.moveStep(i, i + 1)}>↓</button>
              <button type="button" class="remove" aria-label={t('editor.row.remove', { n })} onclick={() => editor.removeStep(i)}>✕</button>
            </td>
          </tr>
        {/if}
      {/each}
    </tbody>
  </table>
</div>
{#if steps.length === 0}<p class="muted">{t('editor.steps.none')}</p>{/if}
<p class="muted drop-hint">{t('editor.drop.hint')}</p>

<div class="add">
  <label data-hint={t('hint.form.editor.action')}>
    {t('editor.add.action')}
    <select value={addAction} onchange={(e) => (adding = e.currentTarget.value)}>
      {#each actions as a (a)}<option value={a}>{a}</option>{/each}
    </select>
  </label>
  <button type="button" disabled={!addAction} onclick={add}>{t('editor.add.step')}</button>
</div>

<style>
  .head,
  .add {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: end;
    margin: 0.5rem 0;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  input,
  select {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.15rem 0.35rem;
  }
  [aria-invalid='true'] {
    border-color: var(--bad);
    outline: 1px solid var(--bad);
  }
  .scroll {
    overflow-x: auto;
    min-height: 3rem;
    border-radius: 6px;
  }
  .scroll.dropping {
    outline: 2px dashed var(--accent);
    outline-offset: 2px;
  }
  tr.group th {
    font-weight: 600;
    color: var(--text);
    background: var(--surface-2);
    padding-block: 0.2rem;
  }
  tr.group th.bad {
    color: var(--bad);
  }
  tr.used > th:first-child {
    box-shadow: inset 3px 0 0 var(--secondary);
  }
  tr.slot td,
  tr.slot th {
    color: var(--muted);
  }
  .use {
    font-family: ui-monospace, monospace;
    font-size: 0.9em;
  }
  .drop-hint {
    font-size: 0.85em;
  }
  /* a run of the case: where each step stands (the word says it, the colour only helps) */
  .run-state {
    display: block;
    font-size: 0.75em;
    font-weight: 400;
    color: var(--muted);
  }
  tr.run-pass > th:first-child {
    box-shadow: inset 3px 0 0 var(--ok);
  }
  tr.run-fail > th:first-child,
  tr.run-fail .run-state {
    color: var(--bad);
  }
  tr.run-fail > th:first-child {
    box-shadow: inset 3px 0 0 var(--bad);
  }
  tr.run-running,
  tr.run-next {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .run-failure {
    margin: 0.25rem 0 0;
    color: var(--bad);
    font-size: 0.85em;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .break span {
    color: var(--muted);
  }
  .break[aria-pressed='true'] span {
    color: var(--bad);
  }
  table {
    border-collapse: collapse;
    width: 100%;
    min-width: 48rem;
  }
  caption {
    text-align: start;
    font-weight: 600;
    padding: 0.25rem 0;
  }
  th,
  td {
    border-bottom: 1px solid var(--line);
    padding: 0.3rem;
    vertical-align: top;
    text-align: start;
  }
  thead th {
    color: var(--muted);
    font-weight: 600;
    font-size: 0.9em;
  }
  tbody th {
    color: var(--muted);
    width: 2rem;
  }
  tr.bad th {
    color: var(--bad);
    box-shadow: inset 3px 0 0 var(--bad);
  }
  .row-tools {
    white-space: nowrap;
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.1rem 0.45rem;
    font: inherit;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    border-color: var(--accent);
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .more {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.3rem;
    align-items: baseline;
    margin-top: 0.25rem;
  }
  .name {
    font-family: ui-monospace, monospace;
    font-size: 0.85em;
    color: var(--muted);
  }
  summary {
    cursor: pointer;
    color: var(--muted);
  }
  .muted {
    color: var(--muted);
  }
  .problems li,
  .cell-problems li {
    color: var(--bad);
  }
  .cell-problems {
    margin: 0.2rem 0 0;
    padding-left: 1rem;
    font-size: 0.85em;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
