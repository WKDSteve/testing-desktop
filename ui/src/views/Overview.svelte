<script lang="ts">
  // The fleet: one row per repository, the last local run and the CI on each system; red rows first.
  import type { Reader } from '../lib/reader.svelte';
  import { endedBy, guardFor, guardTip, guardWord, refusedFor, restartedFor, waitsFor, whyKey } from '../lib/guard';
  import type { Key } from '../lib/i18n';
  import { ciTip, excludedKey, localTip, notesOf, rowsOf, shown, SYSTEMS, type Tip as TipWords, type Tone, type View } from '../lib/model';
  import MetricsView from './Metrics.svelte';
  import Tip from './Tip.svelte';
  import ToneView from './Tone.svelte';

  let { app, t }: { app: Reader; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const fleet = $derived(app.fleet);
  // A commit the runner guard refused waits for its release: a state of its own, counted per repository.
  const waits = (row: View): boolean => waitsFor(app.guards, row, app.released) !== null;
  const waiting = $derived(fleet ? rowsOf(fleet, { only: waits }).length : 0);
  const rows = $derived(fleet ? rowsOf(fleet, { onlyRed: app.onlyRed, query: app.query, only: app.onlyWaiting ? waits : null }) : []);
  // Nothing waits any more: the choice goes, or the fleet would stay empty with no button to undo it.
  $effect(() => {
    if (fleet && waiting === 0) app.onlyWaiting = false;
  });
  const notes = $derived(fleet ? notesOf(fleet) : null);

  function toneWord(tone: Tone): string {
    return t(`tone.${tone}` as Key);
  }

  function tipText(tip: TipWords): string {
    return t(tip.key, tip.params);
  }
</script>

<section aria-labelledby="fleet-heading">
  <div class="bar">
    <h1 id="fleet-heading">{t('fleet.heading')}</h1>
    {#if fleet}
      <span class="muted">{t('fleet.count', { shown: rows.length, total: fleet.repos.length })}</span>
    {/if}
    <label class="filter" data-hint={t('hint.form.fleet.only_red')}><input type="checkbox" bind:checked={app.onlyRed} /> {t('fleet.only_red')}</label>
    {#if waiting > 0}
      <button type="button" class="filter" data-waiting aria-pressed={app.onlyWaiting} onclick={() => (app.onlyWaiting = !app.onlyWaiting)}>{t('waits.count', { n: waiting })}</button>
    {/if}
    <input class="search" type="search" spellcheck="false" data-hint={t('hint.form.fleet.search')} placeholder={t('fleet.search')} aria-label={t('fleet.search')} bind:value={app.query} />
  </div>

  {#if notes?.classesProblem}
    <p class="note bad" role="status">{t('fleet.classes_problem', { problem: shown(notes.classesProblem) ?? '' })}</p>
  {/if}
  {#if notes && notes.excluded > 0}
    <p class="note muted" data-excluded>{t(excludedKey(notes.excluded), { n: notes.excluded })}</p>
  {/if}
  {#if notes?.remoteError}
    <p class="note warn">{t('fleet.remote_error', { error: shown(notes.remoteError) ?? '' })}</p>
  {/if}
  {#if notes && !notes.localRead}
    <p class="note muted">{t('fleet.local_not_read')}</p>
  {/if}
  {#if app.guards?.torn}
    <p class="note warn">{t('guard.note')}</p>
  {/if}
  {#if app.failure}
    <p class="note warn" role="status">{t('phase.failed', { message: shown(app.failure) ?? '' })}</p>
  {/if}

  {#if rows.length === 0}
    <p class="empty">{app.onlyRed && !app.onlyWaiting ? t('fleet.empty_red') : t('fleet.empty')}</p>
  {:else}
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{t('col.repo')}</th>
            <th scope="col">{t('col.local')}</th>
            {#each SYSTEMS as system (system)}
              <th scope="col">{t('col.ci')} {system}</th>
            {/each}
            {#if app.guards || app.guardsAsked}<th scope="col" class="guard">{t('col.guard')}</th>{/if}
          </tr>
        </thead>
        <tbody>
          {#each rows as row (row.key)}
            <tr class:red={row.red}>
              <th scope="row">
                <button type="button" class="link" translate="no" onclick={() => app.open(row.key)}>{shown(row.name)}</button>
                {#if waits(row)}
                  <Tip text={row.why ? `${t('waits.tip')} ${t(whyKey(row.why))}` : t('waits.tip')}><span class="waits" data-waits>{t('waits.word')}</span></Tip>
                  {#if app.hasStep}
                    <button type="button" data-release aria-label={t('waits.open_for', { repo: shown(row.name) ?? '' })} onclick={() => app.showRelease(row.github ?? undefined, row.refused ?? undefined)}>{t('waits.open')}</button>
                  {/if}
                {:else if refusedFor(app.guards, row)}
                  {@const why = refusedFor(app.guards, row)}
                  <Tip text={why ? t(whyKey(why)) : ''}><span class="waits" data-refused>{t('why.word')}</span></Tip>
                {:else if restartedFor(row, app.released) !== null}
                  <Tip text={t('waits.restarted_tip')}><span class="waits settled" data-restarted>{t('waits.restarted')}</span></Tip>
                {/if}
              </th>
              <td>
                <Tip text={tipText(localTip(row))}>
                  {#if row.local}
                    <ToneView tone={row.local.tone} label={row.local.failed > 0 ? t('local.failed', { n: row.local.failed }) : toneWord(row.local.tone)} />
                  {:else}
                    <span class="muted">{t('local.none')}</span>
                  {/if}
                </Tip>
              </td>
              {#each SYSTEMS as system (system)}
                <td>
                  <Tip text={tipText(ciTip(row, system))}>
                    {#if row.run === null}
                      <span class="muted">{t('ci.not_asked')}</span>
                    {:else}
                      <ToneView tone={row.ci[system].tone} label={toneWord(row.ci[system].tone)} link={row.ci[system].link} />
                    {/if}
                  </Tip>
                </td>
              {/each}
              {#if app.guards || (app.guardsAsked && !app.guardsPending)}
                {@const guard = guardFor(app.guards, row.github)}
                {@const ended = guard?.flipped ? ` ${t('guard.flipped', { why: endedBy(guard.flipped, t) })}` : ''}
                <td>
                  <Tip text={t(guardTip(guard)) + ended}>
                    <span class:muted={!guard?.mode} class:warn={ended !== '' || guard?.mode === 'off'}>{t(guardWord(guard))}</span>
                  </Tip>
                </td>
              {:else if app.guardsPending}
                <td></td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}

  <!-- the cost of the heavy runs of all repositories together (`metrics` of the fleet's document, capability
       fleet_metrics): the trend of the whole fleet; an engine without it, or no run, shows nothing here -->
  {#if fleet?.metrics}
    <MetricsView metrics={fleet.metrics} {t} heading="metrics.fleet_heading" id="fleet-metrics-heading" />
  {/if}
</section>

<style>
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 1rem;
    margin-bottom: 0.75rem;
  }
  h1 {
    font-size: 1.25rem;
    margin: 0;
  }
  .search {
    margin-left: auto;
    min-width: 14rem;
  }
  .muted {
    color: var(--muted);
  }
  .note {
    margin: 0.25rem 0;
  }
  /* A state of its own, told by its shape too: a dashed frame, not a tone of the lights. */
  .waits {
    margin-inline: 0.4rem;
    padding: 0 0.35rem;
    border: 1px dashed currentColor;
    border-radius: 0.3rem;
    color: var(--warn);
    font-weight: 400;
    white-space: nowrap;
  }
  /* Released here and started again: nothing is left to do, so no warning tone; the frame stays. */
  .waits.settled {
    color: var(--muted);
  }
  th [data-release] {
    font-weight: 400;
  }
  .bad {
    color: var(--bad);
  }
  .warn {
    color: var(--warn);
  }
  /* A table that is wider than the page scrolls by itself; the page does not widen. */
  .scroll {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: left;
    padding: 0.35rem 0.6rem;
    border-bottom: 1px solid var(--line);
  }
  /* A width of its own: the word that arrives later does not take room from the columns before it. */
  th.guard {
    width: 12rem;
  }
  thead th {
    color: var(--muted);
    font-weight: 600;
  }
  tr.red th[scope='row'] {
    border-left: 3px solid var(--bad);
  }
  .link {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    font: inherit;
    text-align: start;
    /* On one line: the table scrolls sideways anyway, and a name may otherwise break after its hyphen. */
    white-space: nowrap;
    text-decoration: underline;
  }
  .empty {
    color: var(--muted);
  }
</style>
