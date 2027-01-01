<script lang="ts">
  // One machine: what runs on it now, the figures of the period, the days as bars and as a table, the repositories by
  // the time they took, and the single runs. A click on a day narrows the list of runs to it. What the head shows
  // (the period, the button that asks the machines, the state) is the overview's, handed in as snippets.
  import { untrack, type Snippet } from 'svelte';
  import { getFormats } from '../lib/format';
  import type { Key } from '../lib/i18n';
  import { MACHINES_DICTIONARIES } from '../lib/i18n-machines';
  import { byTime, everyDay, greenShare, UNKNOWN_MACHINE, type ChartDay, type History } from '../lib/machineHistory';
  import type { Machine } from '../lib/machines';
  import { shown } from '../lib/model';
  import { getParts } from '../lib/parts';
  import type { Reader } from '../lib/reader.svelte';
  import { timeOf } from '../lib/runWords';
  import BarLegend from './BarLegend.svelte';
  import Choice from './Choice.svelte';
  import DayBars from './DayBars.svelte';
  import RunTable from './RunTable.svelte';

  let {
    app,
    machine: m,
    history,
    days,
    today,
    over,
    kept,
    head,
    foot,
    state: stateOf,
    current,
    t,
  }: {
    app: Reader;
    machine: Machine;
    history: History;
    days: number;
    today: string;
    over: string;
    kept: string | null;
    head: Snippet;
    foot: Snippet;
    state: Snippet<[Machine]>;
    current: Snippet<[Machine]>;
    t: (key: Key, params?: Record<string, string | number>) => string;
  } = $props();

  const formats = getFormats();
  const parts = getParts();
  const list = untrack(() => app.machineRunList());
  // the page of another machine is another component (`{#key}` in the overview)
  const id = untrack(() => m.id);
  const inList = $derived(m.id !== UNKNOWN_MACHINE && !!app.machines?.machines.some((o) => o.id === m.id));
  let of = $state<'runs' | 'time'>('runs');
  let day = $state<string | null>(null);
  let repo = $state('');
  const chart = $derived(everyDay(history, days, today));
  const repos = $derived(byTime(history.repos));
  const share = $derived(greenShare(history.totals));
  /** The names the list can be narrowed to: the hub takes plain names only. */
  const choices = $derived(history.repos.map((r) => r.repo).filter((name) => /^[A-Za-z0-9._-]{1,80}$/.test(name)).sort());

  // The list answers what is chosen; a day of a period that is no longer shown is let go.
  $effect(() => {
    if (day !== null && !chart.some((d) => d.day === day)) day = null;
  });
  $effect(() => {
    void app.machinesAsked;
    void list.ask({ machine: id, ...(repo ? { repo } : {}), ...(day ? { day } : {}) });
    return () => list.stop();
  });

  let heading = $state<HTMLElement | null>(null);
  $effect(() => heading?.focus());

  const count = (n: number): string => formats().number(n);
  const words = (d: ChartDay): string => t('machines.day', { day: formats().day(d.day), n: count(d.runs), red: count(d.red), time: timeOf(d.busySeconds, t) });
  const rowOf = (name: string) => app.fleet?.repos.find((r) => r.name === name);
  const gaps = $derived(history.gaps.map((g) => `machines.gap.${g}`).filter((k): k is Key => k in MACHINES_DICTIONARIES.en));

  function openRepo(key: string): void {
    app.hideMachines();
    void app.open(key);
  }
</script>

{#snippet figures()}
  <dl class="tiles short">
    <div><dt>{over}</dt><dd>{count(history.totals.runs)}</dd></div>
    <div><dt>{t('machines.busy')}</dt><dd>{timeOf(history.totals.busySeconds, t)}</dd></div>
    <div><dt>{t('machines.nothing_new')}</dt><dd>{share === null ? '–' : formats().percent(share)}</dd></div>
    <div><dt>{t('machines.partial')}</dt><dd>{count(history.totals.partial)}</dd></div>
  </dl>
{/snippet}

<section aria-labelledby={parts.phone ? undefined : 'machine-heading'} aria-busy={app.machinesBusy}>
  {#if !parts.phone}<button type="button" class="plain" onclick={() => (app.machineOpen = null)}>← {t('machines.all')}</button>{/if}
  <div class="head">
    <div class="tools">
      {#if !parts.phone}<h1 id="machine-heading" tabindex="-1" bind:this={heading} translate={m.id === UNKNOWN_MACHINE ? undefined : 'no'}>{m.id === UNKNOWN_MACHINE ? t('machines.unnamed') : shown(m.label)}</h1>{/if}
      {#if inList}
        {@render stateOf(m)}
        {#if m.kind}<span class="muted small">{t(`machines.kind.${m.kind}` as Key)}</span>{/if}
      {/if}
    </div>
    <div class="tools">{@render head()}</div>
  </div>
  {@render foot()}
  {#if inList}
    <p>{t('machines.now')}: {@render current(m)}</p>
    <p class="muted small">
      {[
        m.slots === null ? null : t('machines.slots', { n: m.slots }),
        m.load?.cpuPercent == null ? null : t('machines.cpu', { n: m.load.cpuPercent }),
        m.load?.memFreeMb == null ? null : t('machines.mem', { n: count(m.load.memFreeMb) }),
        m.state === 'asleep' && m.wake !== null ? t(m.wake ? 'machines.wakes' : 'machines.no_wake') : null,
        kept,
      ]
        .filter(Boolean)
        .join(' · ')}
    </p>
  {:else if m.id !== UNKNOWN_MACHINE}
    <p class="muted">{t('machines.no_longer')}</p>
  {/if}

  {#if !parts.phone || history.totals.runs === 0}{@render figures()}{/if}

  {#if history.totals.runs === 0}
    <p class="muted">{t(history.since === null ? 'machines.never' : 'machines.nothing')}</p>
  {:else}
    <div class="wide">
      <div class="two">
        <section class="card" aria-labelledby="machine-days" {...parts.panel('machine-days')}>
          {#if parts.phone}{@render figures()}{/if}
          <div class="head">
            <h2 id="machine-days">{t('machines.by_day')}</h2>
            <Choice
              legend={t('machines.show')}
              hint={t('hint.form.machines.show')}
              options={[{ value: 'runs', label: t('machines.runs') }, { value: 'time', label: t('machines.time') }]}
              value={of}
              onchange={(v: 'runs' | 'time') => (of = v)}
            />
          </div>
          <DayBars days={chart} {of} {words} label={t('machines.by_day')} picked={day} onpick={(d) => (day = day === d ? null : d)} />
          {#if parts.phone && day}
            <!-- what the click on a day narrows is in another part here -->
            <button type="button" class="box" onclick={() => parts.go('machine-runs')}>{t('machines.runs_of', { day: formats().day(day) })}</button>
          {/if}
          {#if of === 'runs'}
            <BarLegend figures={history.totals} {t} />
          {/if}
          <details>
            <summary>{t('machines.as_table')}</summary>
            <table>
              <thead><tr><th scope="col">{t('machines.col.day')}</th><th scope="col" class="n">{t('machines.runs')}</th><th scope="col" class="n">{t('machines.red')}</th><th scope="col" class="n">{t('machines.time')}</th></tr></thead>
              <tbody>
                {#each chart.filter((d) => d.runs > 0).reverse() as d (d.day)}
                  <tr><th scope="row">{formats().day(d.day)}</th><td class="n">{count(d.runs)}</td><td class="n">{count(d.red)}</td><td class="n">{timeOf(d.busySeconds, t)}</td></tr>
                {/each}
              </tbody>
            </table>
          </details>
        </section>
        <section class="card" aria-labelledby="machine-repos" {...parts.panel('machine-repos')}>
          <h2 id="machine-repos" class="part-name">{t('machines.repos')}</h2>
          <table>
            <thead><tr><th scope="col">{t('machines.col.repo')}</th><th scope="col" class="n">{t('machines.runs')}</th><th scope="col" class="n">{t('machines.time')}</th><th scope="col" class="n">{t('machines.red')}</th></tr></thead>
            <tbody>
              {#each repos as r (r.repo)}
                {@const row = rowOf(r.repo)}
                <tr>
                  <th scope="row" translate="no">{#if row}<button type="button" class="plain" onclick={() => openRepo(row.key)}>{shown(r.repo)}</button>{:else}{shown(r.repo)}{/if}</th>
                  <td class="n">{count(r.runs)}</td><td class="n">{timeOf(r.busySeconds, t)}</td><td class="n">{count(r.red)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  {/if}

  <section class="card" aria-labelledby="machine-runs" {...parts.panel('machine-runs')}>
    <div class="head">
      <h2 id="machine-runs" class:part-name={day === null}>{day ? t('machines.runs_of', { day: formats().day(day) }) : t('machines.runs_last')}</h2>
      <div class="tools">
        {#if choices.length > 1}
          <label data-hint={t('hint.form.machines.repo')}>
            {t('machines.col.repo')}
            <select bind:value={repo}>
              <option value="">{t('machines.repos_all')}</option>
              {#each choices as name (name)}<option value={name} translate="no">{name}</option>{/each}
            </select>
          </label>
        {/if}
        {#if day}<button type="button" class="box" onclick={() => (day = null)}>{t('machines.whole')}</button>{/if}
      </div>
    </div>
    <RunTable {app} {list} of="machine" {t} />
  </section>

  {#if history.since}<p class="muted small">{t('machines.known_since', { day: formats().day(history.since) })}</p>{/if}
  {#each gaps as key (key)}<p class="muted small">{t(key)}</p>{/each}
</section>

<style>
  .head,
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .head {
    justify-content: space-between;
  }
  h1 {
    font-size: 1.15rem;
    margin: 0.5rem 0;
    overflow-wrap: anywhere;
  }
  h2 {
    margin: 0 0 0.4rem;
    font-size: 0.95rem;
  }
  p {
    margin: 0.25rem 0;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85em;
  }
  .plain {
    padding: 0;
    min-block-size: 1.5rem;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-align: start;
    text-decoration: underline;
    cursor: pointer;
  }
  .box,
  select {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    min-block-size: 2.25rem;
    padding: 0.2rem 0.6rem;
    font: inherit;
    max-inline-size: 100%;
  }
  .box {
    cursor: pointer;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
    gap: 0.6rem;
    margin: 0.75rem 0;
  }
  .tiles > div,
  .card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.7rem 0.85rem;
    min-inline-size: 0;
  }
  dt {
    color: var(--muted);
    font-size: 0.85em;
  }
  dt::first-letter,
  thead th::first-letter {
    text-transform: uppercase;
  }
  dd {
    margin: 0;
    font-size: 1.35rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .wide {
    container-type: inline-size;
  }
  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.75rem;
    margin-block: 0.75rem;
  }
  @container (inline-size > 48rem) {
    .two {
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    }
  }
  table {
    inline-size: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: start;
    vertical-align: baseline;
    padding: 0.3rem 0.5rem 0.3rem 0;
    border-block-end: 1px solid var(--line);
  }
  thead th {
    color: var(--muted);
    font-size: 0.85em;
  }
  tbody th {
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .n {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  summary {
    cursor: pointer;
    font-size: 0.85em;
  }
</style>
