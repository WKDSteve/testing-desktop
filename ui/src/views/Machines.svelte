<script lang="ts">
  // The machines of the pool: which computers take runs of testing.nvim, whether they are awake, what runs on them
  // and how much they got done in the last 7 days. The list is the engine's (`testing machines --json`, through the
  // hub's route `machines`); the page only shows it. Reading never wakes a machine, and it never holds the page: the
  // hub answers within a time limit, with a word when it cannot, or with the list of before marked as old.
  import { getFormats } from '../lib/format';
  import type { Key } from '../lib/i18n';
  import { busyTime, greenPercent, hasHistory, isOccupied, poolSummary, verdictTone, type Machine, type MachineState } from '../lib/machines';
  import type { Reader } from '../lib/reader.svelte';
  import { lengthOf } from '../lib/runWords';
  import Tone from './Tone.svelte';

  let {
    app,
    t,
  }: {
    app: Reader;
    t: (key: Key, params?: Record<string, string | number>) => string;
  } = $props();

  const formats = getFormats();
  const view = $derived(app.machines);
  const summary = $derived(view ? poolSummary(view.machines) : null);

  // The mark in front of a state is a second carrier next to the word (colour alone is not enough for every reader).
  const MARKS: Record<MachineState, string> = { online: '●', asleep: '◐', offline: '✕', unknown: '?' };

  const time = (seconds: number): string => formats().momentOfSeconds(seconds);

  function busy(m: Machine): string {
    const s = m.stats?.busySeconds;
    if (s === null || s === undefined) return '–';
    const { hours, minutes } = busyTime(s);
    return t('machines.hours', { h: hours, m: minutes });
  }

  const number = (n: number | null | undefined): string => (n === null || n === undefined ? '–' : formats().number(n));
  const green = (m: Machine): string => {
    const share = greenPercent(m);
    return share === null ? '–' : formats().percent(share);
  };
  const statusKey = (word: string): Key => `machines.status.${word}` as Key;
</script>

{#if app.machineMissing !== null}
  <p class="problem" role="alert">{t('machines.missing', { name: app.machineMissing })}</p>
{/if}
{#if view && hasHistory(view)}
  <!-- a chunk of its own: loaded when there is a history to show, not parsed at every start -->
  {#await import('./MachineBoard.svelte')}
    <h1 class="part-name">{t('machines.heading')}</h1>
    <p class="muted" role="status">{t('machines.loading')}</p>
  {:then board}
    <board.default {app} {view} {t} />
  {:catch error}
    <p class="problem" role="alert">{t('machines.read_failed', { message: String(error) })}</p>
  {/await}
{:else}
<section aria-labelledby="machines-heading" aria-busy={app.machinesBusy}>
  <div class="head">
    <h1 id="machines-heading" class="part-name">{t('machines.heading')}</h1>
    <button type="button" onclick={() => void app.readMachines()}>{t('machines.refresh')}</button>
  </div>
  <p class="muted">{t('machines.intro')}</p>

  <p class="muted" role="status">
    {#if app.machinesBusy && view === null}
      {t('machines.loading')}
    {:else if view?.fetched !== null && view?.fetched !== undefined}
      {t('machines.updated', { time: time(view.fetched) })}{#if summary && view.status === 'ok'}{' · '}{t('machines.summary', { online: summary.online, total: summary.total, runs: summary.runs })}{/if}
    {/if}
  </p>

  {#if app.machinesFailure}
    <p class="problem" role="alert">{t('machines.read_failed', { message: app.machinesFailure })}</p>
  {/if}

  {#if view && view.status !== 'ok'}
    <p class="problem" role="alert">{t(statusKey(view.status))}</p>
    {#if view.stale && view.fetched !== null}<p class="muted">{t('machines.stale', { time: time(view.fetched) })}</p>{/if}
  {/if}

  {#if view && view.machines.length > 0}
    <ul class="grid">
      {#each view.machines as m (m.id)}
        <li>
          <article class="card" aria-labelledby={`machine-${m.id}`}>
            <header>
              <h2 id={`machine-${m.id}`} translate="no">{m.label}</h2>
              <span class="state {m.state}"><span class="mark" aria-hidden="true">{MARKS[m.state]}</span><span>{t(`machines.state.${m.state}` as Key)}</span></span>
            </header>
            <p class="muted small">
              {#if m.kind}{t(`machines.kind.${m.kind}` as Key)}{/if}
              {#if m.slots !== null}{m.kind ? ' · ' : ''}{t('machines.slots', { n: m.slots })}{/if}
              {#if m.state === 'asleep' && m.wake !== null}<br />{m.wake ? t('machines.wakes') : t('machines.no_wake')}{/if}
            </p>

            <div class="part">
              <h3>{t('machines.now')}</h3>
              {#if isOccupied(m.current)}
                <p>{t('machines.occupied')}</p>
              {:else if m.current && (m.current.what || m.current.repo)}
                <p>
                  <span translate="no">{[m.current.what, m.current.repo, m.current.sha].filter(Boolean).join(' ')}</span>
                  {#if m.current.since}<span class="muted"> · {t('machines.since', { time: formats().moment(m.current.since) })}</span>{/if}
                </p>
              {:else}
                <p class="muted">{m.state === 'online' ? t('machines.idle') : '–'}</p>
              {/if}
              {#if m.load}
                <p class="muted small">
                  {t('machines.load')}:
                  {m.load.cpuPercent === null ? '–' : t('machines.cpu', { n: m.load.cpuPercent })}
                  · {m.load.memFreeMb === null ? '–' : t('machines.mem', { n: formats().number(m.load.memFreeMb) })}
                </p>
              {/if}
            </div>

            <div class="part">
              <h3>{t('machines.last')}</h3>
              {#if m.last.length > 0}
                <ul class="last">
                  {#each m.last.slice(0, 5) as r, i (i)}
                    <li>
                      <Tone tone={verdictTone(r.verdict)} label={r.verdict} />
                      <span class="muted small" translate="no">{[r.repo, r.sha].filter(Boolean).join(' ')}</span>
                      {#if r.durationS !== null}<span class="muted small">· {lengthOf(r.durationS, t)}</span>{/if}
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="muted">{t('machines.last_none')}</p>
              {/if}
            </div>

            <div class="part">
              <h3>{t('machines.stats')}</h3>
              {#if m.stats}
                <dl class="tiles">
                  <div>
                    <dt>{t('machines.runs')}</dt>
                    <dd>{number(m.stats.runs)}</dd>
                  </div>
                  <div>
                    <dt>{t('machines.busy')}</dt>
                    <dd>{busy(m)}</dd>
                  </div>
                  <div>
                    <dt>{t('machines.green')}</dt>
                    <dd>{green(m)}</dd>
                  </div>
                </dl>
              {:else}
                <p class="muted">{t('machines.stats_none')}</p>
              {/if}
            </div>
          </article>
        </li>
      {/each}
    </ul>
    <p class="muted small">{t('machines.key')}</p>
  {:else if view && view.status === 'ok'}
    <p class="muted">{t('machines.empty')}</p>
  {/if}
</section>
{/if}

<style>
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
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
  h3 {
    margin: 0 0 0.25rem;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--muted);
  }
  p {
    margin: 0.2rem 0;
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.75rem;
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
  }
  .grid {
    list-style: none;
    margin: 0.75rem 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr));
    gap: 0.75rem;
  }
  .grid > li {
    min-inline-size: 0;
  }
  .card {
    container-type: inline-size;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    padding: 0.75rem;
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
  .part {
    margin-block-start: 0.75rem;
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
  .last {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .last li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.6rem;
    padding-block: 0.1rem;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
    margin: 0;
  }
  .tiles > div {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    background: var(--bg);
    min-inline-size: 0;
  }
  dt {
    color: var(--muted);
    font-size: 0.8em;
  }
  dd {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  /* a narrow card (a phone, a small window): the three figures stack, one per line */
  @container (inline-size < 17rem) {
    .tiles {
      grid-template-columns: 1fr;
    }
  }
</style>
