<script lang="ts">
  // The machines with what ran on them: an overview of all, and the page of one. Shown when the engine keeps a history
  // (`hasHistory`); without one `Machines.svelte` shows the plain list. The figures are the engine's.
  import '../lib/i18n-machines';
  import { getFormats } from '../lib/format';
  import type { Key } from '../lib/i18n';
  import { addUp, dayOf, everyDay, PERIODS, UNKNOWN_MACHINE, type Figures, type Period } from '../lib/machineHistory';
  import { isBusy, isOccupied, poolNow, type Machine, type MachinesView } from '../lib/machines';
  import { shown } from '../lib/model';
  import type { Reader } from '../lib/reader.svelte';
  import { timeOf } from '../lib/runWords';
  import BarLegend from './BarLegend.svelte';
  import Choice from './Choice.svelte';
  import DayBars from './DayBars.svelte';
  import MachinePage from './MachinePage.svelte';

  let { app, view, t }: { app: Reader; view: MachinesView; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const formats = getFormats();
  const days = $derived(view.days ?? 1);
  const today = $derived(dayOf(view.fetched === null ? new Date() : new Date(view.fetched * 1000), view.tz));
  const now = $derived(poolNow(view.machines));
  const all = $derived(addUp([...view.machines, ...view.former].flatMap((m) => (m.history ? [m.history.totals] : [])).concat(view.unknown ? [view.unknown.totals] : [])));
  const open = $derived.by((): Machine | null => {
    const id = app.machineOpen;
    if (id === null) return null;
    if (id === UNKNOWN_MACHINE && view.unknown) return { ...NOBODY, history: view.unknown };
    return [...view.machines, ...view.former].find((m) => m.id === id) ?? null;
  });
  const NOBODY: Machine = { id: UNKNOWN_MACHINE, label: '', kind: null, state: 'unknown', checked: null, capabilities: [], slots: null, wake: null, load: null, current: null, last: [], stats: null, history: null };

  const periods = $derived(PERIODS.map((value) => ({ value, label: value === 1 ? t('machines.today') : t('machines.days', { n: value }) })));
  const over = $derived(days === 1 ? t('machines.over_today') : t('machines.over', { n: days }));

  /** The state in a word and a mark; a machine that runs something is busy. */
  const stateOf = (m: Machine): { word: Key; mark: string; tone: string } =>
    isBusy(m)
      ? { word: 'machines.busy_now', mark: '◉', tone: 'asleep' }
      : { word: (m.state === 'online' ? 'machines.free' : `machines.state.${m.state}`) as Key, mark: { online: '●', asleep: '◐', offline: '✕', unknown: '?' }[m.state], tone: m.state };

  /** When the figures of the machine itself are from, if not from now. */
  function kept(m: Machine): string | null {
    const own = m.history?.sources.find((s) => s.what === 'machine');
    if (!own || own.state === 'read') return null;
    if (own.state === 'never') return t('machines.source_never');
    return own.at ? t('machines.source_kept', { time: formats().moment(own.at) }) : null;
  }
  const count = (n: number): string => formats().number(n);
  let heading = $state<HTMLElement | null>(null);
  let left = $state<string | null>(null);

  // Back from the page of a machine: the focus is on the machine again, not at the top of the document.
  $effect(() => {
    if (app.machineOpen !== null) left = app.machineOpen;
    else if (left !== null) {
      const button = document.getElementById(`open-${left}`);
      left = null;
      (button ?? heading)?.focus();
    }
  });
</script>

{#snippet state(m: Machine)}
  {@const s = stateOf(m)}
  <span class="state {s.tone}"><span class="mark" aria-hidden="true">{s.mark}</span><span>{t(s.word)}</span></span>
{/snippet}

{#snippet current(m: Machine)}
  <!-- what a machine that does not answer said before is not what runs now -->
  {#if m.state !== 'online'}
    <span class="muted">{t('machines.not_known')}</span>
  {:else if isOccupied(m.current)}
    {t('machines.occupied')}
  {:else if m.current && (m.current.what || m.current.repo)}
    <span translate="no">{shown([m.current.what, m.current.repo, m.current.sha].filter(Boolean).join(' · '))}</span>
    {#if m.current.since}<span class="muted">· {t('machines.since', { time: formats().moment(m.current.since) })}</span>{/if}
  {:else}
    <span class="muted">{t('machines.idle')}</span>
  {/if}
{/snippet}

{#snippet head()}
  <Choice legend={t('machines.period')} hint={t('hint.form.machines.period')} options={periods} value={app.machinesPeriod} onchange={(p: Period) => app.setPeriod(p)} />
  <button type="button" class="ask" aria-busy={app.machinesAsking} title={t('machines.ask_tip')} onclick={() => void app.readMachines(true)}>{t('machines.ask')}</button>
{/snippet}

{#snippet foot()}
  <p class="muted" role="status">
    {#if app.machinesAsking}{t('machines.asking')}{:else if view.fetched !== null}{t('machines.read_at', { time: formats().momentOfSeconds(view.fetched) })}{/if}
  </p>
  {#if app.machinesFailure}<p class="problem" role="alert">{t('machines.read_failed', { message: shown(app.machinesFailure) ?? '' })}</p>{/if}
  {#if view.status !== 'ok'}
    <p class="problem" role="alert">{t(`machines.status.${view.status}` as Key)}{#if view.stale && view.fetched !== null}{' '}{t('machines.stale', { time: formats().momentOfSeconds(view.fetched) })}{/if}</p>
  {/if}
{/snippet}

{#snippet figure(name: string, value: string)}
  <div>
    <dt>{name}</dt>
    <dd>{value}</dd>
  </div>
{/snippet}

{#snippet more(f: Figures)}
  {@render figure(t('machines.runs'), count(f.runs))}
  {@render figure(t('machines.busy'), timeOf(f.busySeconds, t))}
{/snippet}

{#if open?.history}
  {#key open.id}
    <MachinePage {app} machine={open} history={open.history} {days} {today} {over} {head} {foot} {state} {current} kept={kept(open)} {t} />
  {/key}
{:else}
  <section aria-labelledby="machines-heading" aria-busy={app.machinesBusy}>
    <div class="head">
      <h1 id="machines-heading" class="part-name" tabindex="-1" bind:this={heading}>{t('machines.heading')}</h1>
      <div class="tools">{@render head()}</div>
    </div>
    {@render foot()}
    <dl class="tiles short">
      {@render figure(t('machines.free'), count(now.free))}
      {@render figure(t('machines.busy_now'), count(now.busy))}
      {@render figure(t('machines.away'), count(now.away))}
      {@render figure(over, count(all.runs))}
      {@render figure(t('machines.busy'), timeOf(all.busySeconds, t))}
    </dl>
    {#if view.machines.length > 0}
      <ul class="grid">
        {#each view.machines as m (m.id)}
          <li>
            <article class="card" aria-labelledby={`open-${m.id}`}>
              <header>
                <h2>
                  {#if m.history}<button type="button" class="go" id={`open-${m.id}`} translate="no" onclick={() => app.showMachine(m.id)}>{shown(m.label)}</button>
                  {:else}<span id={`open-${m.id}`} translate="no">{shown(m.label)}</span>{/if}
                </h2>
                {@render state(m)}
              </header>
              <p class="muted small">{[m.kind ? t(`machines.kind.${m.kind}` as Key) : null, kept(m)].filter(Boolean).join(' · ')}</p>
              <p>{@render current(m)}</p>
              {#if m.history && m.history.totals.runs > 0}
                <dl class="figures">
                  {@render more(m.history.totals)}
                  {@render figure(t('machines.red'), count(m.history.totals.red))}
                </dl>
                {#if days > 1}
                  <DayBars days={everyDay(m.history, days, today)} />
                  <p class="muted small">{t('machines.per_day', { n: days })}</p>
                {/if}
              {:else if m.history}
                <p class="muted">{t(m.history.since === null ? 'machines.never' : 'machines.nothing')}</p>
              {/if}
            </article>
          </li>
        {/each}
      </ul>
      {#if days > 1}<BarLegend {t} />{/if}
    {/if}
    {#if view.former.length > 0 || view.unknown}
      <h2 class="rest">{t('machines.former')}</h2>
      <ul class="names">
        {#each view.former.filter((m) => m.history) as m (m.id)}
          <li><button type="button" class="go" id={`open-${m.id}`} translate="no" onclick={() => app.showMachine(m.id)}>{shown(m.label)}</button> <span class="muted">{t('machines.n_runs', { n: count(m.history?.totals.runs ?? 0) })}</span></li>
        {/each}
        {#if view.unknown}
          <li><button type="button" class="go" id={`open-${UNKNOWN_MACHINE}`} onclick={() => app.showMachine(UNKNOWN_MACHINE)}>{t('machines.unnamed')}</button> <span class="muted">{t('machines.n_runs', { n: count(view.unknown.totals.runs) })}</span></li>
        {/if}
      </ul>
    {/if}
  </section>
{/if}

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
    margin: 1rem 0 0.5rem;
  }
  h2 {
    margin: 0;
    font-size: 1.05rem;
    overflow-wrap: anywhere;
  }
  .rest {
    font-size: 0.95rem;
    margin-block-start: 1rem;
  }
  p {
    margin: 0.25rem 0;
  }
  .ask {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    min-block-size: 2.25rem;
    padding: 0.2rem 0.75rem;
    font: inherit;
    cursor: pointer;
  }
  .ask:hover {
    border-color: var(--accent);
  }
  .go {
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
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85em;
  }
  .problem {
    color: var(--bad);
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
  dt::first-letter {
    text-transform: uppercase;
  }
  dd {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .tiles dd {
    font-size: 1.35rem;
  }
  .figures {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
    margin: 0.5rem 0;
  }
  .grid {
    list-style: none;
    margin: 0.75rem 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
    gap: 0.75rem;
  }
  .grid > li {
    min-inline-size: 0;
  }
  .card {
    block-size: 100%;
    box-sizing: border-box;
  }
  .card > header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
  }
  .names {
    margin: 0.25rem 0;
    padding-inline-start: 1.1rem;
  }
  .state {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .state.online .mark {
    color: var(--ok);
  }
  .state.asleep .mark {
    color: var(--warn);
  }
  .state.offline .mark {
    color: var(--bad);
  }
  .state.unknown .mark {
    color: var(--muted);
  }
</style>
