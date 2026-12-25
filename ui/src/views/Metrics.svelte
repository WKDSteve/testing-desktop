<script lang="ts">
  // What the heavy runs of one repository cost on the machine that exported it: runs, machine minutes, runs per push,
  // the cache, the queue, per kind of run and per day. The numbers are the engine's (`metrics` of the repository's
  // document, `testing stats`; for the fleet the same part of the fleet's document, all repositories together); the
  // page only adds them up for the tiles.
  import type { Metrics } from '../lib/contract';
  import type { Key } from '../lib/i18n';
  import { getFormats } from '../lib/format';
  import { metricsSummary } from '../lib/model';

  let {
    metrics,
    t,
    heading = 'metrics.heading',
    id = 'metrics-heading',
  }: {
    metrics: Metrics;
    t: (key: Key, params?: Record<string, string | number>) => string;
    heading?: Key;
    id?: string;
  } = $props();

  const sum = $derived(metricsSummary(metrics));
  const most = $derived(Math.max(1, ...metrics.days.map((d) => d.minutes)));
  // green and red per day came with the engine of 2026-12-08; an older export has neither, and then no stripe
  const judged = $derived(metrics.days.some((d) => d.green !== undefined || d.red !== undefined));

  /** The tone of a day in the stripe: red as soon as one run was red, else green with a green run, else none. */
  function tone(d: Metrics['days'][number]): 'red' | 'green' | 'none' {
    if ((d.red ?? 0) > 0) return 'red';
    if ((d.green ?? 0) > 0) return 'green';
    return 'none';
  }

  const formats = getFormats();
  const day = (iso: string): string => formats().day(iso);
  const number = (n: number): string => formats().number(n);

  function verdicts(list: Metrics['kinds'][number]['verdicts']): string {
    return list.map((v) => `${v.verdict} ${v.n}`).join(', ');
  }
</script>

<section aria-labelledby={id}>
  <h2 {id}>{t(heading)}</h2>
  <p class="muted">{t('metrics.period', { first: day(metrics.first), last: day(metrics.last) })}</p>
  <dl class="tiles">
    <div>
      <dt>{t('metrics.runs')}</dt>
      <dd>{number(sum.runs)}</dd>
      {#if metrics.backfilled > 0}<dd class="small">{t('metrics.backfilled', { n: metrics.backfilled })}</dd>{/if}
    </div>
    <div>
      <dt>{t('metrics.minutes')}</dt>
      <dd>{number(sum.minutes)}</dd>
    </div>
    <div>
      <dt>{t('metrics.per_push')}</dt>
      <dd>{sum.perPush === null ? '–' : number(sum.perPush)}</dd>
      <dd class="small">{sum.pushes === null ? t('metrics.pushes_unknown') : t('metrics.pushes', { n: sum.pushes })}</dd>
    </div>
    <div>
      <dt>{t('metrics.cache')}</dt>
      <dd>{sum.hitRate === null ? '–' : formats().percent(sum.hitRate)}</dd>
      <dd class="small">{t('metrics.cache_files', { cached: metrics.cache.cached, selected: metrics.cache.selected })}</dd>
    </div>
    <div>
      <dt>{t('metrics.wait')}</dt>
      <dd>{number(sum.waitMinutes)}</dd>
      <dd class="small">{t('metrics.waited', { n: sum.waited })}</dd>
    </div>
    {#if sum.quickShare !== null}
      <div>
        <dt>{t('metrics.quick')}</dt>
        <dd>{formats().percent(sum.quickShare)}</dd>
      </div>
    {/if}
  </dl>

  {#if metrics.days.length > 0}
    <h3>{t('metrics.per_day')}</h3>
    <ol class="bars">
      {#each metrics.days as d (d.day)}
        {@const words = judged
          ? t('metrics.day_verdicts', {
              day: d.day,
              n: d.runs,
              minutes: number(d.minutes),
              green: d.green ?? 0,
              red: d.red ?? 0,
            })
          : t('metrics.day', { day: d.day, n: d.runs, minutes: number(d.minutes) })}
        <li title={words} aria-label={words}>
          <span class="bar" style:height={`${(d.minutes / most) * 100}%`}></span>
        </li>
      {/each}
    </ol>
    {#if judged}
      <!-- the verdict of each day below its bar; the words of the day above say the same for a screen reader -->
      <ol class="stripe" aria-hidden="true" data-testid="metrics-stripe">
        {#each metrics.days as d (d.day)}
          <li class={tone(d)} data-day={d.day} data-tone={tone(d)}></li>
        {/each}
      </ol>
      <div class="legend" aria-hidden="true">
        <span><i class="key red"></i>{t('metrics.stripe_red')}</span>
        <span><i class="key green"></i>{t('metrics.stripe_green')}</span>
      </div>
    {/if}
  {/if}

  <h3>{t('metrics.per_kind')}</h3>
  <!-- On a narrow page the table scrolls sideways: the keyboard must reach it. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="scroll" role="region" tabindex="0" aria-label={t('metrics.per_kind')}>
    <table>
      <thead>
        <tr>
          <th scope="col">{t('metrics.col.kind')}</th>
          <th scope="col" class="number">{t('metrics.col.runs')}</th>
          <th scope="col" class="number">{t('metrics.col.minutes')}</th>
          <th scope="col" class="number">{t('metrics.col.median')}</th>
          <th scope="col" class="number">{t('metrics.col.wait')}</th>
          <th scope="col">{t('metrics.col.verdicts')}</th>
        </tr>
      </thead>
      <tbody>
        {#each metrics.kinds as k (k.kind)}
          <tr>
            <td>{t(`metrics.kind.${k.kind}` as Key)}</td>
            <td class="number">{number(k.runs)}</td>
            <td class="number">{number(k.minutes)}</td>
            <td class="number">{t('history.seconds', { n: number(k.median_s) })}</td>
            <td class="number">{number(k.wait_minutes)}</td>
            <td class="mono" translate="no">{verdicts(k.verdicts)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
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
  .mono {
    font-family: var(--mono);
    overflow-wrap: anywhere;
  }
  .tiles {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin: 0;
  }
  .tiles > div {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.5rem 0.75rem;
    min-width: 9rem;
    background: var(--surface);
  }
  dt {
    color: var(--muted);
    font-size: 0.85em;
  }
  dd {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 600;
  }
  dd.small {
    font-size: 0.85em;
    font-weight: 400;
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
    border-radius: 4px 4px 0 0;
    background: var(--accent);
  }
  .stripe {
    display: flex;
    gap: 2px;
    list-style: none;
    margin: 2px 0 0;
    padding: 0;
    max-width: 40rem;
  }
  .stripe li {
    flex: 1 1 0;
    max-width: 1.25rem;
    height: 0.4rem;
    border-radius: 0 0 2px 2px;
  }
  .stripe li,
  .key {
    /* the colour is the message here: forced colours keep it (the words of the day carry it for a screen reader) */
    forced-color-adjust: none;
  }
  .red {
    background: var(--bad);
  }
  .green {
    background: var(--ok);
  }
  .none {
    background: var(--line);
  }
  .legend {
    display: flex;
    gap: 0.75rem;
    margin-top: 0.3rem;
    color: var(--muted);
    font-size: 0.85em;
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
