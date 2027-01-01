<script lang="ts">
  // The parts of a view as tabs: one is shown at a time. The choice follows the focus (arrows, Home, End), the chosen
  // one is underlined and not only coloured, and a strip wider than the phone scrolls by itself.
  import type { Key } from '../lib/i18n';
  import type { Part } from './parts';

  let {
    parts,
    value,
    label,
    t,
    onchoose,
  }: {
    parts: Part[];
    value: string | null;
    label: string;
    t: (key: Key, params?: Record<string, string | number>) => string;
    onchoose: (id: string) => void;
  } = $props();

  let strip: HTMLElement | undefined = $state();

  // Only the strip scrolls to the chosen tab, never the page.
  $effect(() => {
    const tab = value === null ? null : strip?.querySelector<HTMLElement>(`#part-${value}`);
    if (!strip || !tab) return;
    const [start, end] = [tab.offsetLeft - strip.offsetLeft, tab.offsetLeft - strip.offsetLeft + tab.offsetWidth];
    const room = 32;
    if (start - room < strip.scrollLeft) strip.scrollLeft = start - room;
    else if (end + room > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = end + room - strip.clientWidth;
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // from the tab with the focus: a screen reader can set it on one that is not chosen
    const at = parts.findIndex((p) => `part-${p.id}` === (event.target as HTMLElement).id);
    if (at < 0) return;
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: parts.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = parts[(to + parts.length) % parts.length];
    if (!next) return;
    onchoose(next.id);
    strip?.querySelector<HTMLElement>(`#part-${next.id}`)?.focus({ preventScroll: true });
  }
</script>

<div class="parts" role="tablist" tabindex="-1" aria-label={label} bind:this={strip} {onkeydown}>
  {#each parts as part (part.id)}
    <button type="button" role="tab" id="part-{part.id}" aria-selected={part.id === value} tabindex={part.id === value ? 0 : -1} onclick={() => onchoose(part.id)}>
      {t(part.label)}
      {#if part.n > 0}<span class="n">{part.n}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .parts {
    display: flex;
    overflow-x: auto;
    background: var(--bg);
    border-block-end: 1px solid var(--line);
    padding-inline: 0.375rem;
  }
  button {
    position: relative;
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-block-size: 48px;
    min-inline-size: 48px;
    padding-inline: 0.625rem;
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--muted);
    font: inherit;
    white-space: nowrap;
  }
  button[aria-selected='true'] {
    color: var(--accent);
    font-weight: 600;
  }
  button[aria-selected='true']::after {
    content: '';
    position: absolute;
    inset-inline: 0;
    inset-block-end: 0;
    border-block-end: 3px solid;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -4px;
  }
  .n {
    min-inline-size: 1.25rem;
    box-sizing: border-box;
    padding-inline: 0.35rem;
    border-radius: var(--radius-pill);
    background: var(--accent);
    color: var(--accent-text);
    font-size: 0.8em;
    font-weight: 600;
    line-height: 1.25rem;
    text-align: center;
  }
  @supports (overscroll-behavior: contain) {
    .parts {
      overscroll-behavior-x: contain;
    }
  }
  /* The tab cut off at the edge says that there are more; a bar below them would only take room. */
  @supports (scrollbar-width: none) {
    .parts {
      scrollbar-width: none;
    }
  }
</style>
