<script lang="ts">
  // The stand-in programs of a test case: a row for each, its answer folded while it has none. What the file could not
  // hold (`fakesValue`) is marked here and not handed on; what the core finds wrong is marked at its part.
  import type { Problem } from '../lib/editor';
  import { answers, emptyFake, FAKE_PARTS, fakeRows, fakesValue, type FakePart, type FakeRow } from '../lib/fakes';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';

  let {
    value,
    problems,
    set,
    t,
  }: {
    value: unknown;
    problems: readonly Problem[];
    set: (value: unknown) => void;
    t: (key: Key, params?: Record<string, string | number>) => string;
  } = $props();

  const id = $props.id();
  // the rows as the file has them when the view starts (it starts again with each read of the file)
  const initial = (): FakeRow[] => fakeRows(value);
  let rows = $state<FakeRow[]>(initial());
  // an answer that is there at the start shows; one that is being typed keeps its place
  let open = $state<boolean[]>(initial().map(answers));
  const faults = $derived(fakesValue(rows).faults);

  function change(next: FakeRow[]): void {
    rows = next;
    const got = fakesValue(next);
    if (Object.keys(got.faults).length === 0) set(got.value);
  }
  const edit = (i: number, row: Partial<FakeRow>): void => change(rows.map((r, n) => (n === i ? { ...r, ...row } : r)));
  const answer = (i: number, part: FakePart, text: string): void => edit(i, { answer: { ...rows[i]!.answer, [part]: text } });
  function add(): void {
    rows = [...rows, emptyFake()];
    open = [...open, false];
  }
  function remove(i: number): void {
    open = open.filter((_, n) => n !== i);
    change(rows.filter((_, n) => n !== i));
  }
  const saidOf = (at: string): string =>
    problems
      .filter((p) => p.at === at)
      .map((p) => shown(p.message) ?? '')
      .join(' · ');
</script>

{#each rows as row, i (i)}
  {@const at = `fakes.${row.name.trim()}`}
  {@const fault = faults[i]}
  {@const said = [fault ? t(`editor.head.fake.${fault}`) : '', row.name.trim() === '' ? '' : saidOf(at)].filter(Boolean).join(' · ')}
  <div class="fake">
    <div class="line">
      <label data-hint={t('hint.form.editor.head.fake.name')}>
        {t('editor.head.fake.name', { n: i + 1 })}
        <input type="text" autocomplete="off" autocapitalize="none" spellcheck="false" translate="no" class="mono" aria-invalid={said !== ''} aria-describedby={said ? `${id}-${i}-p` : undefined} value={row.name} oninput={(e) => edit(i, { name: e.currentTarget.value })} />
      </label>
      <button type="button" onclick={() => remove(i)}>{t('editor.head.fake.remove', { n: i + 1 })}</button>
    </div>
    {#if said}<span class="problem" id={`${id}-${i}-p`}>{said}</span>{/if}
    <details bind:open={open[i]}>
      <summary>{t('editor.head.fake.answer', { n: i + 1 })}</summary>
      <div class="parts">
        {#each FAKE_PARTS as part (part)}
          {@const own = saidOf(`${at}.${part}`)}
          {@const refs = own ? `${id}-${i}-${part}-p` : undefined}
          <div class="part">
            <label data-hint={t(`hint.form.editor.head.fake.${part}`)}>
              {t(`editor.head.fake.${part}`, { n: i + 1 })}
              {#if part === 'stdout' || part === 'stderr'}
                <textarea rows="2" spellcheck="false" translate="no" class="mono" aria-invalid={own !== ''} aria-describedby={refs} value={row.answer[part]} oninput={(e) => answer(i, part, e.currentTarget.value)}></textarea>
              {:else}
                <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" aria-invalid={own !== ''} aria-describedby={refs} value={row.answer[part]} oninput={(e) => answer(i, part, e.currentTarget.value)} />
              {/if}
            </label>
            {#if own}<span class="problem" id={refs}>{own}</span>{/if}
          </div>
        {/each}
      </div>
    </details>
  </div>
{/each}
<button type="button" onclick={add}>{t('editor.head.fake.add')}</button>

<style>
  .fake {
    margin-bottom: 0.6rem;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.4rem;
  }
  .parts {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: 0.4rem 1rem;
    margin: 0.3rem 0 0 1rem;
  }
  .part,
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;
  }
  summary {
    cursor: pointer;
  }
  input,
  textarea {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.4rem;
  }
  textarea {
    min-block-size: 2lh;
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
  .problem {
    color: var(--bad);
    font-size: 0.9em;
  }
</style>
