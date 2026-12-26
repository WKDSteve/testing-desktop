<script lang="ts">
  // One number of a tile list (`dl`): what it is called, the number, a line or two below it, and behind "?" what it
  // counts. The explanation opens with a tap or the keyboard (a native disclosure), not by pointing at it.
  import type { Key } from '../lib/i18n';

  let {
    label,
    value,
    notes = [],
    change = null,
    explain,
    t,
  }: {
    label: string;
    value: string;
    notes?: string[];
    /** The comparison with the period before; a tone only where up or down is clearly good or bad. */
    change?: { up: boolean | null; text: string; tone: 'good' | 'bad' | 'plain' } | null;
    explain: string;
    t: (key: Key, params?: Record<string, string | number>) => string;
  } = $props();
</script>

<div class="tile">
  <dt>{label}</dt>
  <dd class="value">{value}</dd>
  {#if change}
    <dd class="small change {change.tone}">
      {#if change.up !== null}<span aria-hidden="true">{change.up ? '▲' : '▼'}</span>{/if}
      {change.text}
    </dd>
  {/if}
  {#each notes as note, i (i)}
    <dd class="small">{note}</dd>
  {/each}
  <dd class="explain">
    <details>
      <summary aria-label={t('stat.explain', { what: label })}><span aria-hidden="true">?</span></summary>
      <p>{explain}</p>
    </details>
  </dd>
</div>

<style>
  .tile {
    position: relative;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.5rem 0.75rem;
    min-width: 0;
    background: var(--surface);
  }
  dt {
    color: var(--muted);
    font-size: 0.85em;
    /* room for the "?" at the corner */
    padding-inline-end: 2.25rem;
    min-height: 2rem;
  }
  dd {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 600;
  }
  dd.small,
  dd.explain {
    font-size: 0.85em;
    font-weight: 400;
  }
  dd.small {
    color: var(--muted);
  }
  dd.change.good {
    color: var(--ok);
  }
  dd.change.bad {
    color: var(--bad);
  }
  summary {
    position: absolute;
    top: 0;
    inset-inline-end: 0;
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    list-style: none;
    cursor: pointer;
    color: var(--muted);
  }
  summary::-webkit-details-marker {
    display: none;
  }
  /* the circle is what is seen, the whole summary (44px) is what is tapped */
  summary span {
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border: 1px solid var(--line);
    border-radius: 50%;
  }
  details[open] summary {
    color: var(--accent);
    font-weight: 700;
  }
  p {
    margin: 0.4rem 0 0;
    padding-top: 0.4rem;
    border-top: 1px solid var(--line);
  }
</style>
