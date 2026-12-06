<script lang="ts">
  // The file that is open in the editor: its head (what it is, its title, its engine) and its problems as the core of
  // the hub names them; for a run list the cases it runs, in order.
  import { casesOf, kindOf, type Loaded } from '../lib/editor';
  import type { Editor } from '../lib/editor.svelte';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';

  let { editor, loaded, t }: { editor: Editor; loaded: Loaded; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  // `loaded?.`: while the file goes (deleted, renamed) the props are read once more before this view goes away
  const kind = $derived(kindOf(loaded?.file ?? '')?.kind ?? 'case');
  const doc = $derived(loaded?.doc ?? null);
  const title = $derived(typeof doc?.['title'] === 'string' ? doc['title'] : '');
  const engine = $derived(typeof doc?.['engine'] === 'string' ? doc['engine'] : null);
</script>

<article class="file" aria-labelledby="case-file-heading">
  <h2 id="case-file-heading">
    <span class="kind">{t(`editor.kind.${kind}` as Key)}</span>
    <span translate="no">{loaded.file}</span>
  </h2>
  {#if loaded.refused}
    <p class="bad" role="alert">{t('editor.refused', { message: shown(loaded.refused.message) ?? '' })}</p>
  {:else if doc}
    {#if title}<p class="title">{title}</p>{/if}
    {#if engine}<p class="muted">{t('editor.engine', { engine })}</p>{/if}
    {#if kind === 'list'}
      <h3>{t('editor.list.cases')}</h3>
      {#if casesOf(doc).length === 0}
        <p class="muted">{t('editor.list.empty')}</p>
      {:else}
        <ol class="cases">
          {#each casesOf(doc) as id, i (`${i}:${id}`)}
            <li translate="no">{id}</li>
          {/each}
        </ol>
      {/if}
    {/if}
    {#if loaded.problems.length > 0}
      <h3>{t('editor.problems', { n: loaded.problems.length })}</h3>
      <ul class="problems">
        {#each loaded.problems as p, i (i)}
          <li><code translate="no">{p.at || loaded.file}</code> {shown(p.message)}</li>
        {/each}
      </ul>
    {/if}
  {/if}
  {#if editor.error?.code === 'changed'}
    <p class="bad">{t('editor.error.changed', { message: '' })}</p>
  {/if}
</article>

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
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .problems li {
    color: var(--bad);
  }
</style>
