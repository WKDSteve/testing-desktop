<script lang="ts">
  // One field of a step, typed in as the catalog of the engine says: a choice for an `enum`, a box for a `boolean`, a
  // number, JSON for a structure, a target of a module or a selector for a target, text for the rest. What is typed is
  // handed on once it has the form of a value; a text that has none (a word in a number) is marked here and not handed
  // on. Whether the step is right is the core's to say: its problems for this field come in as `problems`.
  import { inputOf, parseText, takesModule, textOf, useOf, type FieldSpec, type Use } from '../lib/steps';
  import type { Key } from '../lib/i18n';

  let {
    field,
    value,
    label,
    problems = [],
    uses = [],
    onchange,
    t,
  }: {
    field: FieldSpec;
    value: unknown;
    /** The name of the input for a screen reader: the field and its step. */
    label: string;
    problems?: readonly string[];
    /** The targets of the modules of the case's engine, for a field that takes one. */
    uses?: readonly Use[];
    onchange: (value: unknown) => void;
    t: (key: Key, params?: Record<string, string | number>) => string;
  } = $props();

  const id = $props.id();
  const kind = $derived(inputOf(field));
  const use = $derived(useOf(value));
  const offersUse = $derived(takesModule(field) && (uses.length > 0 || use !== null));
  // the text while it is typed; `null`: the text of the value
  let raw = $state<string | null>(null);
  let formProblem = $state<'number' | 'integer' | 'json' | null>(null);
  const shownText = $derived(raw ?? textOf(field, value));
  const hint = $derived(field.summary ?? t('hint.form.editor.field'));
  const invalid = $derived(formProblem !== null || problems.length > 0);
  const useKey = (u: Use): string => JSON.stringify([u.module, u.target]);

  function typed(text: string): void {
    raw = text;
    const parsed = parseText(field, text);
    if (parsed.ok) {
      formProblem = null;
      onchange(parsed.value);
    } else {
      formProblem = parsed.problem;
    }
  }

  function chooseUse(key: string): void {
    raw = null;
    formProblem = null;
    if (key === '') {
      onchange('');
      return;
    }
    const [module, target] = JSON.parse(key) as [string, string];
    onchange({ module, target });
  }
</script>

<div class="field">
  {#if kind === 'enum'}
    <select aria-label={label} data-hint={hint} aria-invalid={invalid} aria-describedby={invalid ? `${id}-p` : undefined} value={typeof value === 'string' ? value : ''} onchange={(e) => onchange(e.currentTarget.value || undefined)}>
      {#if !field.required || typeof value !== 'string' || !field.values.includes(value)}<option value="">—</option>{/if}
      {#each field.values as v (v)}<option value={v}>{v}</option>{/each}
    </select>
  {:else if kind === 'boolean'}
    <input type="checkbox" aria-label={label} data-hint={hint} aria-invalid={invalid} aria-describedby={invalid ? `${id}-p` : undefined} checked={value === true} onchange={(e) => onchange(e.currentTarget.checked ? true : undefined)} />
  {:else if kind === 'true'}
    <input type="checkbox" aria-label={label} data-hint={hint} checked disabled />
  {:else}
    {#if offersUse}
      <select aria-label={t('editor.field.use', { label })} data-hint={t('hint.form.editor.use')} value={use ? useKey(use) : ''} onchange={(e) => chooseUse(e.currentTarget.value)}>
        <option value="">{t('editor.field.own')}</option>
        {#if use && !uses.some((u) => useKey(u) === useKey(use))}<option value={useKey(use)}>{use.module} › {use.target}</option>{/if}
        {#each uses as u (useKey(u))}<option value={useKey(u)}>{u.module} › {u.target}</option>{/each}
      </select>
    {/if}
    {#if !use}
      <input
        type="text"
        aria-label={label}
        data-hint={hint}
        spellcheck="false"
        autocomplete="off"
        inputmode={kind === 'integer' ? 'numeric' : kind === 'number' ? 'decimal' : undefined}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-p` : undefined}
        class={{ mono: kind !== 'text' }}
        value={shownText}
        oninput={(e) => typed(e.currentTarget.value)}
        onblur={() => formProblem === null && (raw = null)}
      />
    {/if}
  {/if}
  {#if invalid}
    <span class="problem" id={`${id}-p`}>
      {#if formProblem}{t(`editor.field.bad.${formProblem}` as Key)}{/if}
      {#each problems as p, i (i)}{i > 0 || formProblem ? ' · ' : ''}{p}{/each}
    </span>
  {/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;
  }
  input[type='text'],
  select {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.15rem 0.35rem;
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
  }
  .mono {
    font-family: ui-monospace, monospace;
    font-size: 0.9em;
  }
  [aria-invalid='true'] {
    border-color: var(--bad);
    outline: 1px solid var(--bad);
  }
  .problem {
    color: var(--bad);
    font-size: 0.85em;
  }
</style>
