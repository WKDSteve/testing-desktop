<script lang="ts">
  // The targets of the open module: each a name and how the engine finds the element (a CSS selector, `{ role, name }`,
  // `{ text }`, an accessible name on the desktop). The cases that use the module name a target by its name; a target
  // added here shows in each of them as a row to give an action, one taken away is marked there by the core.
  import type { Editor } from '../lib/editor.svelte';
  import { isId } from '../lib/editor';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';
  import { targetsOf, type FieldSpec } from '../lib/steps';
  import FieldInput from './FieldInput.svelte';
  import ScanPick from './ScanPick.svelte';

  let { editor, t }: { editor: Editor; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const targets = $derived(targetsOf(editor.draft));
  const problems = $derived(editor.checked.problems);
  const engine = $derived(typeof editor.draft?.['engine'] === 'string' ? editor.draft['engine'] : '');
  const TARGET: FieldSpec = { name: 'target', type: 'target', summary: null, required: true, min: null, max: null, values: [] };
  let newName = $state('');
  let tried = $state(false);
  const nameProblem = $derived.by((): Key | null => {
    if (!isId(newName)) return 'editor.target.bad_name';
    return targets.some(([n]) => n === newName) ? 'editor.target.taken' : null;
  });

  function setTargets(entries: [string, unknown][]): void {
    if (!editor.draft) return;
    editor.edit({ ...editor.draft, targets: Object.fromEntries(entries) });
  }

  function setTarget(name: string, value: unknown): void {
    setTargets(targets.map(([n, v]) => [n, n === name ? (value ?? '') : v]));
  }

  function add(event: SubmitEvent): void {
    event.preventDefault();
    tried = true;
    if (nameProblem) return;
    setTargets([...targets, [newName, '']]);
    newName = '';
    tried = false;
  }

  const messages = (name: string): string[] =>
    problems.filter((p) => p.field === `targets.${name}` || p.at === `targets.${name}`).map((p) => shown(p.message) ?? '');
  const otherProblems = $derived(problems.filter((p) => !targets.some(([n]) => p.field === `targets.${n}` || p.at === `targets.${n}`)));
</script>

<div class="head">
  <label data-hint={t('hint.form.editor.title')}>
    {t('editor.form.title')}
    <input value={typeof editor.draft?.['title'] === 'string' ? editor.draft['title'] : ''} autocomplete="off" oninput={(e) => editor.setHead('title', e.currentTarget.value)} />
  </label>
  <label data-hint={t('hint.form.editor.engine')}>
    {t('editor.form.engine')}
    <select value={engine} onchange={(e) => editor.setHead('engine', e.currentTarget.value)}>
      {#each ['browser', 'webview', 'desktop'] as e (e)}<option value={e}>{e}</option>{/each}
    </select>
  </label>
</div>
{#if otherProblems.length > 0}
  <ul class="problems">
    {#each otherProblems as p, i (i)}<li><code translate="no">{p.at || '—'}</code> {shown(p.message)}</li>{/each}
  </ul>
{/if}

<table class="targets">
  <caption>{t('editor.targets.caption', { n: targets.length })}</caption>
  <thead>
    <tr>
      <th scope="col">{t('editor.col.name')}</th>
      <th scope="col">{t('editor.col.target')}</th>
      <th scope="col"><span class="sr">{t('editor.col.row')}</span></th>
    </tr>
  </thead>
  <tbody>
    <!-- keyed by the read as well: a text typed into a field that was no target yet goes with Discard and another file -->
    {#each targets as [name, value] (`${editor.reads}:${name}`)}
      <tr>
        <th scope="row" translate="no">{name}</th>
        <td>
          <FieldInput field={TARGET} {value} label={t('editor.target.of', { name })} problems={messages(name)} onchange={(v) => setTarget(name, v)} {t} />
        </td>
        <td>
          <button type="button" aria-label={t('editor.target.remove', { name })} onclick={() => setTargets(targets.filter(([n]) => n !== name))}>✕</button>
        </td>
      </tr>
    {/each}
  </tbody>
</table>
{#if targets.length === 0}<p class="muted">{t('editor.targets.none')}</p>{/if}

<form class="add" onsubmit={add}>
  <label data-hint={t('hint.form.editor.target_name')}>
    {t('editor.target.new')}
    <input bind:value={newName} spellcheck="false" autocomplete="off" aria-invalid={tried && nameProblem !== null} aria-describedby="editor-target-hint" />
  </label>
  <button type="submit">{t('editor.target.add')}</button>
  <p id="editor-target-hint" class={tried && nameProblem ? 'bad' : 'muted'}>{tried && nameProblem ? t(nameProblem) : t('editor.form.id_hint')}</p>
</form>

<ScanPick {editor} {t} />

<style>
  .head,
  .add {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: end;
    margin: 0.5rem 0;
  }
  .add p {
    flex-basis: 100%;
    margin: 0;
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
  table {
    border-collapse: collapse;
    width: 100%;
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
    text-align: start;
    vertical-align: top;
  }
  thead th {
    color: var(--muted);
    font-size: 0.9em;
  }
  tbody th {
    font-family: ui-monospace, monospace;
    font-weight: normal;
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
  button:hover {
    border-color: var(--accent);
  }
  .muted {
    color: var(--muted);
  }
  .bad,
  .problems li {
    color: var(--bad);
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
