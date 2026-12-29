<script lang="ts">
  // The further fields of the head of the open test case (app, sizes, task, feature, judge, manual, notes, and the
  // fields of an rpc case): those of the case's engine, and any other the file has, so that it can be taken out. An
  // empty field is taken out of the file. What the core says is wrong with a field is marked at it before anything is
  // saved; a size that is no whole number is marked here and not handed on. A rare field (`rare` in HEAD_FIELDS) that is
  // empty and has no problem waits in a folded group of its own, so that the table of steps is not pushed down.
  import type { Editor } from '../lib/editor.svelte';
  import { ATTACH_PARTS, belongs, HOST_PARTS, headFieldsFor, hostText, hostValue, LIMIT_PARTS, limitValue, partProblems, splitRare, linesValue, PIXEL_ENGINES, problemsOfField, sizeRows, sizesValue, textOf, textValue, tmuxChoice, tmuxValue, flagChoice, flagValue, type HeadField, type AttachPart, type HostPart, type LimitPart, type SizeRow } from '../lib/head';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';
  import Fakes from './Fakes.svelte';

  let { editor, t }: { editor: Editor; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const id = $props.id();
  const doc = $derived(editor.draft);
  const engine = $derived(typeof doc?.['engine'] === 'string' ? doc['engine'] : '');
  const fields = $derived(headFieldsFor(engine, doc));
  const pixels = $derived(PIXEL_ENGINES.includes(engine));
  const problems = $derived(editor.checked.problems);
  // a rare field typed in while it is folded stays there until the view starts again (it would lose the focus)
  let kept = $state(new Set<string>());
  const split = $derived(splitRare(fields, doc, problems, kept));
  function keep(f: HeadField): void {
    if (!kept.has(f.name) && split.folded.includes(f)) kept = new Set([...kept, f.name]);
  }
  const setHead = (f: HeadField, value: unknown): void => {
    keep(f);
    editor.setHead(f.name, value);
  };
  // a field of several parts (a host, a window that is open already, the limits of the steps) marks each part on its own
  const partsOf = (f: HeadField): readonly string[] => (f.input === 'host' ? HOST_PARTS : f.input === 'attach' ? ATTACH_PARTS : f.input === 'limits' ? LIMIT_PARTS : []);
  const partValue = (f: HeadField, part: string, text: string): unknown =>
    f.input !== 'limits' ? hostValue(doc?.[f.name], part as HostPart | AttachPart, text) : limitValue(doc?.[f.name], part as LimitPart, text);
  const messagesOf = (f: HeadField): string[] => {
    // a stand-in marks its own parts (Fakes.svelte): here only what is said of the field as a whole
    if (f.input === 'fakes') return problems.filter((p) => p.step === null && p.at === f.name).map((p) => shown(p.message) ?? '');
    const parts = partsOf(f);
    return (parts.length > 0 ? partProblems(problems, f.name, parts).whole! : problemsOfField(problems, f.name)).map((p) => shown(p.message) ?? '');
  };

  // open at the start when the file has one of the fields already, or the core finds a problem in one
  let open = $state(startsOpen());
  function startsOpen(): boolean {
    const d = editor.draft;
    return headFieldsFor(typeof d?.['engine'] === 'string' ? d['engine'] : '', d).some((f) => d?.[f.name] !== undefined || problemsOfField(editor.checked.problems, f.name).length > 0);
  }

  // what is typed while it is typed (a list keeps its empty last line); `undefined`: the text of the value
  let raw = $state<Record<string, string>>({});
  const textIn = (f: HeadField): string => raw[f.name] ?? textOf(doc?.[f.name]);
  function typed(f: HeadField, text: string): void {
    raw = { ...raw, [f.name]: text };
    setHead(f, f.input === 'lines' ? linesValue(text) : textValue(text));
  }
  function settled(f: HeadField): void {
    const { [f.name]: _, ...rest } = raw;
    raw = rest;
  }

  // the sizes as rows of two numbers; handed on once every row has whole numbers
  // the sizes as the file has them when the view starts (it starts again with each read of the file)
  const initialSizes = (): SizeRow[] => sizeRows(editor.draft?.['sizes']);
  let sizes = $state<SizeRow[]>(initialSizes());
  let badSizes = $state<number[]>([]);
  function setSizes(next: SizeRow[]): void {
    sizes = next;
    const got = sizesValue(next);
    badSizes = got.bad;
    if (got.bad.length === 0) editor.setHead('sizes', got.value);
  }
  const setSize = (i: number, part: 'rows' | 'cols', text: string): void => setSizes(sizes.map((s, n) => (n === i ? { ...s, [part]: text } : s)));
  const addSize = (): void => setSizes([...sizes, pixels ? { rows: '720', cols: '1280' } : { rows: '24', cols: '80' }]);
  const removeSize = (i: number): void => setSizes(sizes.filter((_, n) => n !== i));
</script>

{#snippet cell(f: HeadField)}
  {@const messages = messagesOf(f)}
  {@const invalid = messages.length > 0 || (f.input === 'sizes' && badSizes.length > 0)}
  {@const describedBy = invalid ? `${id}-${f.name}-p` : undefined}
  <div class={['cell', { wide: f.input === 'lines' || f.input === 'longtext' || f.input === 'sizes' || f.input === 'host' || f.input === 'attach' || f.input === 'limits' || f.input === 'fakes' }]}>
    {#if f.input === 'host' || f.input === 'attach' || f.input === 'limits'}
      {@const parts = partsOf(f)}
      {@const hp = partProblems(problems, f.name, parts)}
      {@const word = f.input === 'limits' ? 'limit' : f.input}
      <fieldset class={{ invalid: invalid || parts.some((part) => hp[part]!.length > 0) }} aria-describedby={describedBy} data-hint={t(`hint.form.editor.head.${f.name}` as Key)}>
        <legend>{t(`editor.head.field.${f.name}` as Key)}</legend>
        {#if !belongs(f, engine)}<span class="muted">{t('editor.head.other_engine')}</span>{/if}
        <div class="host">
          {#each parts as part (part)}
            {@const own = hp[part]!.length > 0}
            {@const bad = own || hp.whole!.length > 0}
            {@const refs = [own ? `${id}-${f.name}-${part}-p` : '', hp.whole!.length > 0 ? `${id}-${f.name}-p` : ''].filter(Boolean).join(' ')}
            <div class="part">
              <label data-hint={t(`hint.form.editor.head.${word}.${part}` as Key)}>
                {t(`editor.head.${word}.${part}` as Key)}
                <input
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  class="mono"
                  translate="no"
                  inputmode={f.input === 'limits' ? 'numeric' : undefined}
                  aria-invalid={bad}
                  aria-describedby={refs || undefined}
                  value={hostText(doc?.[f.name], part as HostPart)}
                  oninput={(e) => setHead(f, partValue(f, part, e.currentTarget.value))}
                />
              </label>
              {#if own}<span class="problem" id={`${id}-${f.name}-${part}-p`}>{hp[part]!.map((p) => shown(p.message) ?? '').join(' · ')}</span>{/if}
            </div>
          {/each}
        </div>
      </fieldset>
    {:else if f.input === 'fakes'}
      <fieldset class={{ invalid }} aria-describedby={describedBy} data-hint={t('hint.form.editor.head.fakes')}>
        <legend>{t('editor.head.field.fakes')}</legend>
        {#if !belongs(f, engine)}<span class="muted">{t('editor.head.other_engine')}</span>{/if}
        <Fakes value={doc?.[f.name]} problems={problems.filter((p) => p.step === null)} set={(value) => setHead(f, value)} {t} />
      </fieldset>
    {:else if f.input === 'sizes'}
      <fieldset class={{ invalid }} aria-describedby={describedBy} data-hint={t('hint.form.editor.head.sizes')}>
        <legend>{t('editor.head.field.sizes')}</legend>
        {#each sizes as s, i (i)}
          <div class="size">
            <label data-hint={t(pixels ? 'hint.form.editor.head.width' : 'hint.form.editor.head.cols')}>
              {t(pixels ? 'editor.head.width' : 'editor.head.cols', { n: i + 1 })}
              <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" aria-invalid={badSizes.includes(i)} value={s.cols} oninput={(e) => setSize(i, 'cols', e.currentTarget.value)} />
            </label>
            <span aria-hidden="true">×</span>
            <label data-hint={t(pixels ? 'hint.form.editor.head.height' : 'hint.form.editor.head.rows')}>
              {t(pixels ? 'editor.head.height' : 'editor.head.rows', { n: i + 1 })}
              <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" aria-invalid={badSizes.includes(i)} value={s.rows} oninput={(e) => setSize(i, 'rows', e.currentTarget.value)} />
            </label>
            <button type="button" onclick={() => removeSize(i)}>{t('editor.head.size.remove', { n: i + 1 })}</button>
          </div>
        {/each}
        <button type="button" onclick={addSize}>{t('editor.head.size.add')}</button>
      </fieldset>
    {:else}
      <label data-hint={t(`hint.form.editor.head.${f.name}` as Key)}>
        {t(`editor.head.field.${f.name}` as Key)}
        {#if !belongs(f, engine)}<span class="muted">{t('editor.head.other_engine')}</span>{/if}
        {#if f.input === 'choice'}
          <select aria-invalid={invalid} aria-describedby={describedBy} value={typeof doc?.[f.name] === 'string' ? doc[f.name] : ''} onchange={(e) => setHead(f, e.currentTarget.value || undefined)}>
            <option value="">—</option>
            {#each f.values as v (v)}<option value={v}>{v}</option>{/each}
          </select>
        {:else if f.name === 'feature' && editor.features !== null}
          {@const now = textOf(doc?.[f.name])}
          <select aria-invalid={invalid} aria-describedby={describedBy} value={now} onchange={(e) => setHead(f, textValue(e.currentTarget.value))}>
            <option value="">—</option>
            {#each editor.features as feature (feature.id)}<option value={feature.id}>{feature.id}: {shown(feature.title)}</option>{/each}
            {#if now !== '' && !editor.features.some((x) => x.id === now)}<option value={now}>{t('editor.head.feature.unknown', { id: now })}</option>{/if}
          </select>
        {:else if f.input === 'tmux'}
          {@const choice = tmuxChoice(doc?.[f.name])}
          <select aria-invalid={invalid} aria-describedby={describedBy} value={choice} onchange={(e) => setHead(f, tmuxValue(e.currentTarget.value))}>
            <option value="">—</option>
            <option value="off">{t('editor.head.tmux.off')}</option>
            <option value="on">{t('editor.head.tmux.on')}</option>
            {#if choice === 'other'}<option value="other">{textOf(doc?.[f.name])}</option>{/if}
          </select>
        {:else if f.input === 'flag'}
          {@const choice = flagChoice(doc?.[f.name])}
          <select aria-invalid={invalid} aria-describedby={describedBy} value={choice} onchange={(e) => setHead(f, flagValue(e.currentTarget.value))}>
            <option value="">—</option>
            <option value="on">{t('editor.head.flag.on')}</option>
            {#if choice === 'off' || choice === 'other'}<option value={choice}>{textOf(doc?.[f.name])}</option>{/if}
          </select>
        {:else if f.input === 'lines' || f.input === 'longtext'}
          <textarea rows="3" aria-invalid={invalid} aria-describedby={describedBy} value={textIn(f)} oninput={(e) => typed(f, e.currentTarget.value)} onblur={() => settled(f)}></textarea>
        {:else}
          <input
            type="text"
            autocomplete="off"
            spellcheck="false"
            class={{ mono: f.input === 'id' }}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            value={textIn(f)}
            oninput={(e) => typed(f, e.currentTarget.value)}
            onblur={() => settled(f)}
          />
        {/if}
      </label>
    {/if}
    {#if f.input === 'lines'}<span class="muted small">{t('editor.head.lines')}</span>{/if}
    {#if invalid}
      <span class="problem" id={`${id}-${f.name}-p`}>
        {#if f.input === 'sizes' && badSizes.length > 0}{t('editor.head.size.bad')}{/if}
        {#each messages as m, i (i)}{i > 0 || (f.input === 'sizes' && badSizes.length > 0) ? ' · ' : ''}{m}{/each}
      </span>
    {/if}
  </div>
{/snippet}

{#if fields.length > 0}
  <details class="more-head" bind:open>
    <summary>{t('editor.head.more')}</summary>
    <div class="grid">
      {#each split.shown as f (f.name)}{@render cell(f)}{/each}
      {#if split.folded.length > 0}
        <details class="rare cell wide">
          <summary>{t('editor.head.rare', { n: split.folded.length })}</summary>
          <div class="grid">
            {#each split.folded as f (f.name)}{@render cell(f)}{/each}
          </div>
        </details>
      {/if}
    </div>
  </details>
{/if}

<style>
  .more-head {
    margin: 0.25rem 0 0.75rem;
  }
  summary {
    cursor: pointer;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: 0.5rem 1rem;
    margin-top: 0.5rem;
  }
  .cell {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;
  }
  .cell.wide {
    grid-column: 1 / -1;
  }
  .rare {
    display: block;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  fieldset {
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.4rem 0.6rem;
    margin: 0;
  }
  fieldset.invalid {
    border-color: var(--bad);
  }
  .size {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.4rem;
    margin-bottom: 0.4rem;
  }
  .part {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    flex: 1 1 14rem;
  }
  .host {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1rem;
  }
  .size input {
    inline-size: 7ch;
  }
  input,
  select,
  textarea {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.4rem;
  }
  textarea {
    min-block-size: 3lh;
  }
  @supports (resize: vertical) {
    textarea {
      resize: vertical;
    }
  }
  .mono {
    font-family: ui-monospace, monospace;
  }
  [aria-invalid='true'] {
    border-color: var(--bad);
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
  button:hover {
    border-color: var(--accent);
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85em;
  }
  .problem {
    color: var(--bad);
    font-size: 0.9em;
  }
</style>
