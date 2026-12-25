<script lang="ts">
  // What ran per day, as bars: how the runs of a day ended, or how long they took. With `onpick` each day with a run
  // is a button (one stop of the Tab key, the arrow keys go from day to day); without it the bars are a picture beside
  // figures that say the same, and a screen reader skips them.
  import { getFormats } from '../lib/format';
  import type { ChartDay } from '../lib/machineHistory';

  let {
    days,
    of = 'runs',
    words,
    label = '',
    picked = null,
    onpick,
  }: {
    days: ChartDay[];
    of?: 'runs' | 'time';
    words?: (day: ChartDay) => string;
    label?: string;
    picked?: string | null;
    onpick?: (day: string) => void;
  } = $props();

  const formats = getFormats();
  const size = (d: ChartDay): number => (of === 'runs' ? d.runs : d.busySeconds);
  const most = $derived(Math.max(1, ...days.map(size)));
  const withRuns = $derived(days.filter((d) => d.runs > 0));
  /** The one day the Tab key stops at: the picked one, else the newest. */
  const stop = $derived((withRuns.find((d) => d.day === picked) ?? withRuns.at(-1))?.day ?? null);
  let box = $state<HTMLElement | null>(null);

  const parts = (d: ChartDay): [string, number][] =>
    of === 'time' ? [['time', d.busySeconds]] : [['green', d.green], ['other', Math.max(0, d.runs - d.green - d.red)], ['red', d.red]];

  function onkeydown(event: KeyboardEvent): void {
    const buttons = [...(box?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])];
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    buttons[to]?.focus();
  }
</script>

{#snippet stack(d: ChartDay)}
  {#each parts(d) as [kind, n] (kind)}
    {#if n > 0}<span class="part {kind}" style:block-size={`${(n / most) * 94}%`}></span>{/if}
  {/each}
{/snippet}

{#if onpick}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="bars" role="group" aria-label={label} bind:this={box} {onkeydown}>
    {#each days as d (d.day)}
      {@const text = words?.(d) ?? d.day}
      <button
        type="button"
        class="day"
        title={text}
        aria-label={text}
        aria-pressed={d.day === picked}
        disabled={d.runs === 0}
        tabindex={d.day === stop ? 0 : -1}
        onclick={() => onpick(d.day)}>{@render stack(d)}</button
      >
    {/each}
  </div>
  <div class="axis" aria-hidden="true"><span>{formats().day(days[0]?.day ?? '')}</span>{#if days.length > 1}<span>{formats().day(days.at(-1)?.day ?? '')}</span>{/if}</div>
{:else}
  <div class="bars mini" aria-hidden="true">
    {#each days as d (d.day)}<div class="day">{@render stack(d)}</div>{/each}
  </div>
{/if}

<style>
  .bars {
    display: flex;
    align-items: stretch;
    gap: 2px;
    block-size: 10rem;
    border-block-end: 1px solid var(--line);
  }
  .bars.mini {
    block-size: 2.75rem;
  }
  .day {
    flex: 1 1 0;
    min-inline-size: 0;
    max-inline-size: 2rem;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 2px;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
  }
  button.day:enabled {
    cursor: pointer;
  }
  button.day:enabled:hover,
  button.day[aria-pressed='true'] {
    background: var(--surface-2);
  }
  button.day[aria-pressed='true'] {
    box-shadow: 0 2px 0 var(--text);
  }
  button.day:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
  .part {
    display: block;
    flex: none;
    min-block-size: 2px;
    /* the colour is the information: a page in forced colours keeps it */
    forced-color-adjust: none;
  }
  .part:first-child {
    border-radius: 4px 4px 0 0;
  }
  .green,
  .time {
    background: var(--chart-2);
  }
  .red {
    background: var(--bad);
  }
  .other {
    background: var(--muted);
  }
  .axis {
    display: flex;
    justify-content: space-between;
    color: var(--muted);
    font-size: 0.85em;
  }
</style>
