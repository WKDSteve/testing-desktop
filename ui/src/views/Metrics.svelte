<script lang="ts">
  // What the heavy runs of one repository cost on the machine that exported it, and how they ended: machine minutes (the
  // last week against the one before), the queue, the verdicts, the time per kind of run and per day. The numbers are the
  // engine's (`metrics` of the repository's document, `testing stats`; for the fleet the same part of the fleet's
  // document, all repositories together); the page only adds them up.
  import type { Metrics } from '../lib/contract';
  import type { Key } from '../lib/i18n';
  import { getFormats } from '../lib/format';
  import { verdictCounts, weekMinutes, wholeKinds, type VerdictCount } from '../lib/insight';
  import { metricsSummary } from '../lib/model';
  import StatTile from './StatTile.svelte';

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
  const week = $derived(weekMinutes(metrics));
  const verdicts = $derived(verdictCounts(wholeKinds(metrics.kinds)));
  const kinds = $derived([...metrics.kinds].sort((a, b) => b.minutes - a.minutes));
  const longest = $derived(Math.max(1, ...metrics.kinds.map((k) => k.minutes)));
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

  /** The minutes of the last week against the week before: more is not bad by itself, so no tone. */
  const change = $derived.by(() => {
    if (week === null || week.previous === null) return null;
    const by = Math.round((week.minutes - week.previous) * 10) / 10;
    if (by === 0) return { up: null, text: t('stat.same_week'), tone: 'plain' as const };
    return { up: by > 0, text: t(by > 0 ? 'metrics.more_week' : 'metrics.less_week', { n: number(Math.abs(by)) }), tone: 'plain' as const };
  });

  function words(list: VerdictCount[]): string {
    return list.map((v) => `${number(v.n)} ${t(`verdict.${v.group}` as Key)}`).join(', ');
  }

  function dayWords(d: Metrics['days'][number]): string {
    return judged
      ? t('metrics.day_verdicts', { day: d.day, n: d.runs, minutes: number(d.minutes), green: d.green ?? 0, red: d.red ?? 0 })
      : t('metrics.day', { day: d.day, n: d.runs, minutes: number(d.minutes) });
  }
</script>

<section aria-labelledby={id}>
  <h2 {id} class="part-name">{t(heading)}</h2>
  <p class="muted">{t('metrics.period', { first: day(metrics.first), last: day(metrics.last) })}</p>
  <dl class="tiles">
    <StatTile
      {t}
      label={week === null ? t('metrics.minutes') : t('metrics.minutes_week')}
      value={number(week === null ? sum.minutes : week.minutes)}
      {change}
      notes={[
        t('metrics.total', { minutes: number(sum.minutes), n: number(sum.runs) }),
        ...(metrics.backfilled > 0 ? [t('metrics.backfilled', { n: metrics.backfilled })] : []),
      ]}
      explain={t('metrics.explain.minutes')}
    />
    <StatTile
      {t}
      label={t('metrics.wait')}
      value={number(sum.waitMinutes)}
      notes={[t(sum.waited === 1 ? 'metrics.waited_one' : 'metrics.waited', { n: sum.waited })]}
      explain={t('metrics.explain.wait')}
    />
  </dl>

  {#if verdicts.length > 0}
    <h3>{t('metrics.outcomes')}</h3>
    <!-- the legend below says the same in words and numbers, in the order of the bar -->
    <div class="stack" aria-hidden="true">
      {#each verdicts as v (v.group)}
        <i class="group-{v.group}" style:flex-grow={v.n}></i>
      {/each}
    </div>
    <ul class="legend" data-testid="metrics-outcomes">
      {#each verdicts as v (v.group)}
        <li><i class="key group-{v.group}" aria-hidden="true"></i>{t(`verdict.${v.group}` as Key)}: {number(v.n)}</li>
      {/each}
    </ul>
    <p class="muted small">{t('metrics.outcomes_note')}</p>
  {/if}

  <h3>{t('metrics.per_kind')}</h3>
  <ul class="kinds">
    {#each kinds as k (k.kind)}
      {@const ended = words(verdictCounts([k]))}
      <li data-runs={k.runs}>
        <span class="kind">{t(`metrics.kind.${k.kind}` as Key)}</span>
        <span class="track" aria-hidden="true"><span class="fill" style:width={`${(k.minutes / longest) * 100}%`}></span></span>
        <span class="minutes">{t('metrics.minutes_n', { n: number(k.minutes) })}</span>
        <span class="about muted small">
          {t('metrics.kind_about', { n: number(k.runs), median: number(k.median_s), wait: number(k.wait_minutes) })}{ended === '' ? '' : ` · ${ended}`}
        </span>
      </li>
    {/each}
  </ul>

  {#if metrics.days.length > 0}
    <h3>{t('metrics.per_day')}</h3>
    <ol class="bars">
      {#each metrics.days as d (d.day)}
        <li title={dayWords(d)} aria-label={dayWords(d)}>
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
    <!-- a bar is too small to tap: the numbers of the days are also a list to open -->
    <details class="days">
      <summary>{t('stat.day_numbers')}</summary>
      <ul>
        {#each [...metrics.days].reverse() as d (d.day)}
          <li>{dayWords(d)}</li>
        {/each}
      </ul>
    </details>
  {/if}

  <details class="more">
    <summary>{t('stat.more')}</summary>
    <dl class="tiles">
      <StatTile
        {t}
        label={t('metrics.per_push')}
        value={sum.perPush === null ? '–' : number(sum.perPush)}
        notes={[sum.pushes === null ? t('metrics.pushes_unknown') : t('metrics.pushes', { n: sum.pushes })]}
        explain={t('metrics.explain.per_push')}
      />
      <StatTile
        {t}
        label={t('metrics.cache')}
        value={sum.hitRate === null ? '–' : formats().percent(sum.hitRate)}
        notes={[t('metrics.cache_files', { cached: metrics.cache.cached, selected: metrics.cache.selected })]}
        explain={t('metrics.explain.cache')}
      />
      {#if sum.quickShare !== null}
        <StatTile {t} label={t('metrics.quick')} value={formats().percent(sum.quickShare)} explain={t('metrics.explain.quick')} />
      {/if}
    </dl>
  </details>
</section>

<style>
  h2 {
    font-size: 1rem;
    margin: 1rem 0 0.5rem;
  }
  h3 {
    margin: 1rem 0 0.4rem;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85em;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(12rem, 100%), 1fr));
    align-items: start;
    gap: 0.75rem;
    margin: 0;
  }
  summary {
    min-height: 2.75rem;
    line-height: 2.75rem;
    cursor: pointer;
  }
  .stack {
    display: flex;
    gap: 2px;
    height: 1.1rem;
    max-width: 40rem;
  }
  .stack i {
    flex-basis: 0;
    min-width: 4px;
  }
  .stack i:first-child {
    border-radius: 4px 0 0 4px;
  }
  .stack i:last-child {
    border-radius: 0 4px 4px 0;
  }
  /* each group has its own pattern besides its colour, and the same order in the bar and in the legend */
  .stack i,
  .stripe li,
  .key {
    /* the colour is the message here: forced colours keep it (the words carry it for a screen reader) */
    forced-color-adjust: none;
  }
  .group-green {
    background: var(--ok);
  }
  .group-flaky {
    background: radial-gradient(circle, var(--surface) 1px, transparent 1.5px) 0 0 / 6px 6px var(--chart-4);
  }
  .group-known {
    background: var(--muted);
  }
  .group-new,
  .group-red,
  .red {
    background: repeating-linear-gradient(45deg, transparent 0 3px, var(--surface) 3px 5px) var(--bad);
  }
  .group-red {
    background: repeating-linear-gradient(90deg, transparent 0 3px, var(--surface) 3px 5px) var(--bad);
  }
  .group-none {
    background: var(--line);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    margin: 0.4rem 0 0;
    padding: 0;
    list-style: none;
    color: var(--muted);
    font-size: 0.85em;
  }
  .legend span,
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .key {
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 2px;
    display: inline-block;
  }
  .kinds {
    list-style: none;
    margin: 0;
    padding: 0;
    max-width: 40rem;
  }
  .kinds li {
    display: grid;
    grid-template-columns: minmax(6rem, 9rem) 1fr auto;
    align-items: center;
    gap: 0 0.5rem;
    padding: 0.3rem 0;
    border-bottom: 1px solid var(--line);
  }
  .track {
    height: 0.75rem;
    background: var(--surface-2);
    border-radius: 4px;
  }
  .fill {
    display: block;
    height: 100%;
    min-width: 2px;
    border-radius: 4px;
    background: var(--accent);
    forced-color-adjust: none;
  }
  .minutes {
    text-align: right;
    white-space: nowrap;
  }
  .about {
    grid-column: 1 / -1;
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
  .green {
    background: var(--ok);
  }
  .none {
    background: var(--line);
  }
</style>
