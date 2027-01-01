<script lang="ts">
  // The log of the runs of one repository: what can be said about it, the runs per day, and the list of runs. The numbers
  // are the engine's (`history` of the repository's document); the page only shows them, on the hub and from a folder.
  // The list can be searched and cut to a period, and what it shows can be saved as CSV or JSON: a download of what the
  // page already holds, nothing is written anywhere else (docs/SECURITY.md).
  import type { Case, History, HistoryRun } from '../lib/contract';
  import type { Key } from '../lib/i18n';
  import { getFormats } from '../lib/format';
  import { redRows } from '../lib/insight';
  import { getParts } from '../lib/parts';
  import { filterRuns, firstWithCases, greenPercent, RUN_PERIODS, runsCsv, runsJson, runsWithCases, runTone, shown, skipRows, type RunPeriod, type Tone } from '../lib/model';
  import type { Snippet } from 'svelte';
  import CopyIcon from './CopyIcon.svelte';
  import StatTile from './StatTile.svelte';
  import ToneView from './Tone.svelte';

  let {
    history,
    repo,
    cases: red_cases = [],
    t,
    more,
  }: {
    history: History;
    repo: string;
    cases?: Case[];
    t: (key: Key, params?: Record<string, string | number>) => string;
    /** What else belongs to the single runs, below their list. */
    more?: Snippet | undefined;
  } = $props();

  const parts = getParts();

  const formats = getFormats();

  let onlyRed = $state(false);
  let query = $state('');
  let period = $state<RunPeriod>(null);

  const stats = $derived(history.stats);
  const rate = $derived(greenPercent(stats.green, stats.red));
  const before = $derived(greenPercent(stats.previous.green, stats.previous.red));
  const most = $derived(Math.max(1, ...stats.days.map((d) => d.n)));
  const red = $derived(redRows(history, red_cases));
  // more green is better: the one comparison here with a tone of its own
  const change = $derived.by(() => {
    if (rate === null || before === null) return null;
    const by = rate - before;
    if (by === 0) return { up: null, text: t('history.same_before'), tone: 'plain' as const };
    return { up: by > 0, text: t(by > 0 ? 'history.more_before' : 'history.less_before', { n: Math.abs(by) }), tone: by > 0 ? ('good' as const) : ('bad' as const) };
  });
  const runs = $derived(filterRuns(history.runs, { onlyRed, query, days: period }));

  // the slowest cases and the reasons of the skips, of one run at a time: the newest whole one until another is chosen;
  // the choice is kept by the id and time of the run, as each read of the document brings new objects. Without the
  // fields (an older engine) nothing shows
  const keyOf = (run: HistoryRun): string => `${run.ts} ${run.run ?? ''}`;
  const named = $derived(runsWithCases(history.runs));
  const first = $derived(firstWithCases(history.runs));
  let picked = $state('');
  const cases = $derived(named.find((run) => keyOf(run) === picked) ?? first);
  const skips = $derived(skipRows(cases?.skips));

  /** The file name of a download: the repository's name with what is not safe in a file name replaced. */
  function fileName(ext: string): string {
    return `${repo.replace(/[^A-Za-z0-9._-]+/g, '_') || 'runs'}-runs.${ext}`;
  }

  /** Hand the shown runs to the browser as a file to save. */
  function save(kind: 'csv' | 'json') {
    const text = kind === 'csv' ? runsCsv(runs) : runsJson(repo, runs);
    const blob = new Blob([text], { type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(kind);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const when = (iso: string): string => formats().moment(iso);

  function seconds(ms: number | null): string {
    return ms === null ? '–' : t('history.seconds', { n: formats().number(ms / 1000) });
  }

  function toneWord(tone: Tone): string {
    return t(`tone.${tone}` as Key);
  }

  function redOf(run: HistoryRun): number {
    return run.red.length + run.red_more;
  }
</script>

{#snippet saving()}
  <span class="save">
    <button type="button" onclick={() => save('csv')} disabled={runs.length === 0}>{t('history.save_csv')}</button>
    <button type="button" onclick={() => save('json')} disabled={runs.length === 0}>{t('history.save_json')}</button>
  </span>
{/snippet}

<section aria-labelledby={parts.phone ? undefined : 'history-heading'}>
  <div {...parts.panel('history')}>
  <h2 id="history-heading" class="part-name">{t('history.heading')}</h2>
  {#if history.runs.length === 0}
    <p class="muted">{t('history.none')}</p>
  {:else}
    <dl class="tiles">
      <StatTile
        {t}
        label={t('history.rate', { days: stats.period_days })}
        value={rate === null ? '–' : formats().percent(rate)}
        {change}
        notes={[
          t('history.whole_runs', { n: stats.n }),
          t('history.before_note', { share: before === null ? '–' : formats().percent(before), n: stats.previous.n }),
        ]}
        explain={t('history.explain.rate')}
      />
      <StatTile
        {t}
        label={t('history.median')}
        value={seconds(stats.ms_median)}
        notes={[t('history.p90', { value: seconds(stats.ms_p90) })]}
        explain={t('history.explain.median')}
      />
      {#if stats.red_since}
        <StatTile {t} label={t('history.red_since')} value={when(stats.red_since)} explain={t('history.explain.red_since')} />
      {/if}
    </dl>

    {#if red.length > 0}
      <h3>{t('history.red_top')}</h3>
      <ul class="red-top">
        {#each red as item, i (i)}
          <li>
            <span class="times">{item.n} ×</span>
            <span class="what">
              <span class="mono" translate="no">{shown(item.id)}</span>
              <span class="small muted">
                {#if item.flaky}<span class="tag">{t('detail.flaky')}</span>{/if}
                {#if item.lastSeen}{t('history.last_red', { when: when(item.lastSeen) })}{/if}
              </span>
            </span>
            <CopyIcon text={item.copy} label={t('copy.case', { what: shown(item.id) ?? '' })} {t} />
          </li>
        {/each}
      </ul>
      <p class="muted small">{t('history.red_top_note')}</p>
    {/if}

    {#if stats.days.length > 0}
      <h3>{t('history.per_day')}</h3>
      <div class="legend" aria-hidden="true">
        <span><i class="key green"></i>{t('tone.green')}</span>
        <span><i class="key red"></i>{t('tone.red')}</span>
        <span><i class="key other"></i>{t('history.other')}</span>
      </div>
      <ol class="bars">
        {#each stats.days as day (day.day)}
          {@const other = day.n - day.green - day.red}
          {@const words = t('history.day', { day: day.day, n: day.n, green: day.green, red: day.red })}
          <li title={words} aria-label={words}>
            <span class="bar" style:height={`${(day.n / most) * 100}%`}>
              {#if other > 0}<span class="part other" style:flex-grow={other}></span>{/if}
              {#if day.red > 0}<span class="part red" style:flex-grow={day.red}></span>{/if}
              {#if day.green > 0}<span class="part green" style:flex-grow={day.green}></span>{/if}
            </span>
          </li>
        {/each}
      </ol>
      <details>
        <summary>{t('stat.day_numbers')}</summary>
        <ul>
          {#each [...stats.days].reverse() as day (day.day)}
            <li>{t('history.day', { day: day.day, n: day.n, green: day.green, red: day.red })}</li>
          {/each}
        </ul>
      </details>
    {/if}

    {#if stats.flaky.length > 0}
      <h3>{t('history.flaky')}</h3>
      <ul class="ids">
        {#each stats.flaky as id, i (i)}
          <li class="mono" translate="no">{shown(id)}</li>
        {/each}
      </ul>
    {/if}
    {#if cases}
      <div class="runs-head">
        <h3>{t('history.cases')}</h3>
        <label data-hint={t('hint.form.history.cases_run')}>
          {t('history.cases_run')}
          <select value={keyOf(cases)} onchange={(e) => (picked = e.currentTarget.value)}>
            {#each named as run, i (i)}
              <option value={keyOf(run)}>{when(run.ts)}{#if run.scope === 'partial'}, {t('history.partial')}{/if}</option>
            {/each}
          </select>
        </label>
      </div>
      <div class="cases">
        {#if cases.slowest && cases.slowest.length > 0}
          <div>
            <h4 id="history-slowest">{t('history.slowest')}</h4>
            <ol class="ids" aria-labelledby="history-slowest">
              {#each cases.slowest as slow, i (i)}
                <li><span class="count">{seconds(slow.ms)}</span> <span class="mono" translate="no">{shown(slow.id)}</span></li>
              {/each}
            </ol>
          </div>
        {/if}
        {#if skips.length > 0}
          <div>
            <h4 id="history-skips">{t('history.skips')}</h4>
            <ul class="ids" aria-labelledby="history-skips">
              {#each skips as skip, i (i)}
                <li><span class="count">{skip.n} ×</span> {skip.rest ? t('history.skips_other') : shown(skip.reason)}</li>
              {/each}
            </ul>
          </div>
        {/if}
      </div>
    {/if}
  {/if}
  </div>

  {#if history.runs.length > 0}
  <div {...parts.panel('runs')}>
    <div class="runs-head">
      <h3 class="part-name">{t('history.runs')}</h3>
      <label data-hint={t('hint.form.history.only_red')}><input type="checkbox" bind:checked={onlyRed} /> {t('history.only_red')}</label>
      <input class="search" type="search" spellcheck="false" data-hint={t('hint.form.history.search')} placeholder={t('history.search')} aria-label={t('history.search')} bind:value={query} />
      <label data-hint={t('hint.form.history.period')}>
        {t('history.period')}
        <select bind:value={period}>
          {#each RUN_PERIODS as p (p ?? 'all')}
            <option value={p}>{p === null ? t('history.period.all') : t('history.period.days', { n: p })}</option>
          {/each}
        </select>
      </label>
      <span class="muted">{t('history.shown', { shown: runs.length, total: history.runs.length })}</span>
      {#if !parts.phone}{@render saving()}{/if}
    </div>
    <!-- On a narrow page the table scrolls sideways: the keyboard must reach it. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="scroll" role="region" tabindex="0" aria-label={t('history.runs')}>
      <!-- The roles are said again: drawn as rows on a phone, a table is none any more for some browsers. -->
      <!-- svelte-ignore a11y_no_redundant_roles -->
      <table class="runs" role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">{t('history.col.time')}</th>
            <th role="columnheader" scope="col">{t('history.col.what')}</th>
            <th role="columnheader" scope="col">{t('history.col.result')}</th>
            <th role="columnheader" scope="col" class="number">{t('history.col.duration')}</th>
            <th role="columnheader" scope="col">{t('history.col.commit')}</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <!-- By position: nothing in the log says that the id of a run is unique. -->
          {#each runs as run, i (i)}
            <tr role="row">
              <td role="cell" class="when">{when(run.ts)}</td>
              <td role="cell" class="kind">
                {t(`history.kind.${run.kind}` as Key)}{#if run.profile} ({shown(run.profile)}){/if}{#if run.scope === 'partial'}, {t('history.partial')}{/if}
              </td>
              <td role="cell" class="result">
                <ToneView tone={runTone(run.verdict)} label={toneWord(runTone(run.verdict))} />
                {#if redOf(run) > 0}<span class="muted">{t('local.failed', { n: redOf(run) })}</span>{/if}
              </td>
              <td role="cell" class="number">{seconds(run.ms)}</td>
              <td role="cell" class="mono" translate="no">{run.sha ? run.sha.slice(0, 7) : '–'}{#if run.dirty} {t('history.dirty')}{/if}</td>
            </tr>
          {:else}
            <tr role="row"><td role="cell" colspan="5" class="muted">{onlyRed && query === '' && period === null ? t('history.none_red') : t('history.none_match')}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if history.runs_omitted > 0}
      <p class="muted">{t('history.omitted', { n: history.runs_omitted })}</p>
    {/if}
    {#if parts.phone}{@render saving()}{/if}
    {@render more?.()}
  </div>
  {/if}
</section>

<style>
  h2 {
    font-size: 1rem;
    margin: 1rem 0 0.5rem;
  }
  h3 {
    margin: 1rem 0 0.4rem;
  }
  .muted,
  .small {
    color: var(--muted);
  }
  .small {
    font-size: 0.85em;
    font-weight: 400;
  }
  .mono {
    font-family: var(--mono);
    overflow-wrap: anywhere;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(12rem, 100%), 1fr));
    align-items: start;
    gap: 0.75rem;
    margin: 0;
  }
  .red-top {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .red-top li {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.4rem 0;
    border-bottom: 1px solid var(--line);
  }
  .times {
    flex: none;
    min-width: 2.5rem;
    font-weight: 700;
  }
  .what {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .tag {
    border: 1px solid var(--chart-4);
    border-radius: 1rem;
    padding: 0 0.4rem;
    margin-inline-end: 0.4rem;
    color: var(--text);
  }
  summary {
    min-height: 2.75rem;
    line-height: 2.75rem;
    cursor: pointer;
  }
  .legend {
    display: flex;
    gap: 0.75rem;
    color: var(--muted);
    font-size: 0.85em;
    margin-bottom: 0.25rem;
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .key {
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 2px;
    display: inline-block;
  }
  .green {
    background: var(--ok);
  }
  /* stripes besides the colour: red is told apart from green without it, and it sits above it */
  .red {
    background: repeating-linear-gradient(45deg, transparent 0 3px, var(--surface) 3px 5px) var(--bad);
  }
  .other {
    background: var(--muted);
  }
  .bars {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    list-style: none;
    margin: 0;
    padding: 0;
    height: 4.5rem;
    border-bottom: 1px solid var(--line);
    max-width: 40rem;
  }
  .bars li {
    flex: 1 1 0;
    max-width: 1.25rem;
    height: 100%;
    display: flex;
    align-items: flex-end;
  }
  .bars li:hover {
    background: var(--surface-2);
  }
  .bar {
    width: 100%;
    min-height: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .part {
    flex-basis: 0;
    min-height: 2px;
  }
  .part:first-child {
    border-radius: 4px 4px 0 0;
  }
  .ids {
    margin: 0;
    padding-left: 1.1rem;
  }
  .count {
    color: var(--muted);
  }
  .cases {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
    gap: 0.5rem 1.5rem;
  }
  .cases li {
    overflow-wrap: anywhere;
  }
  h4 {
    font-size: 1em;
    margin: 0.2rem 0 0.3rem;
  }
  .runs-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem 1rem;
  }
  .runs-head .search {
    min-width: 12rem;
  }
  .runs-head .save {
    display: flex;
    gap: 0.5rem;
    margin-left: auto;
  }
  /* the buttons of the page (as the sheets of a repository): its colours, in both schemes */
  .save button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .save button:hover:not(:disabled) {
    border-color: var(--accent);
  }
  .save button:disabled {
    color: var(--muted);
    cursor: default;
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th,
  td {
    text-align: left;
    padding: 0.3rem 0.75rem 0.3rem 0;
    border-bottom: 1px solid var(--line);
    white-space: nowrap;
    font-weight: 400;
  }
  th {
    color: var(--muted);
  }
  .number {
    text-align: right;
  }
</style>
