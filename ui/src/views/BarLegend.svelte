<script lang="ts">
  // What the colours of the bars per day mean; with the figures of the period each says its number.
  import type { Key } from '../lib/i18n';
  import type { Figures } from '../lib/machineHistory';
  import { getFormats } from '../lib/format';

  let { figures = null, t }: { figures?: Figures | null; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const formats = getFormats();
  const parts = $derived<[string, Key, number][]>([
    ['green', 'machines.nothing_new', figures?.green ?? 0],
    ['red', 'machines.red', figures?.red ?? 0],
    ['other', 'machines.no_verdict', figures ? Math.max(0, figures.runs - figures.green - figures.red) : 0],
  ]);
</script>

<ul>
  {#each parts as [kind, word, n] (kind)}
    <li><i class={kind} aria-hidden="true"></i>{t(word)}{#if figures}{' '}{formats().number(n)}{/if}</li>
  {/each}
</ul>

<style>
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    margin: 0.4rem 0;
    padding: 0;
    list-style: none;
    font-size: 0.85em;
  }
  i {
    display: inline-block;
    inline-size: 0.75rem;
    block-size: 0.75rem;
    margin-inline-end: 0.35rem;
    border-radius: 2px;
    forced-color-adjust: none;
  }
  .green {
    background: var(--chart-2);
  }
  .red {
    background: var(--bad);
  }
  .other {
    background: var(--muted);
  }
</style>
