<script lang="ts">
  // The repositories on the phone: one row each, the red ones first, with the last local run and the CI as a whole. What
  // the table of the PC says beyond that (each system, the runner guard) is on the page of the repository. The search
  // and the choices are the reader's, as on the PC.
  import type { Reader } from '../lib/reader.svelte';
  import { refusedFor, restartedFor, waitsFor } from '../lib/guard';
  import type { Key } from '../lib/i18n';
  import { excludedKey, notesOf, rowsOf, shown, type View } from '../lib/model';
  import ToneView from '../views/Tone.svelte';
  import { ciWords, localWords } from './words';

  let { app, t }: { app: Reader; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const fleet = $derived(app.fleet);
  const waits = (row: View): boolean => waitsFor(app.guards, row, app.released) !== null;
  const waiting = $derived(fleet ? rowsOf(fleet, { only: waits }).length : 0);
  const rows = $derived(fleet ? rowsOf(fleet, { onlyRed: app.onlyRed, query: app.query, only: app.onlyWaiting ? waits : null }) : []);
  // Nothing waits any more: the choice goes, or the list would stay empty with no button to undo it.
  $effect(() => {
    if (fleet && waiting === 0) app.onlyWaiting = false;
  });
  const notes = $derived(fleet ? notesOf(fleet) : null);
</script>

<div class="find">
  <input class="search" type="search" spellcheck="false" data-hint={t('hint.form.fleet.search')} placeholder={t('fleet.search')} aria-label={t('fleet.search')} bind:value={app.query} />
  <button type="button" class="choice" data-hint={t('hint.form.fleet.only_red')} aria-pressed={app.onlyRed} onclick={() => (app.onlyRed = !app.onlyRed)}>{t('fleet.only_red')}</button>
  {#if waiting > 0}
    <button type="button" class="choice" data-waiting aria-pressed={app.onlyWaiting} onclick={() => (app.onlyWaiting = !app.onlyWaiting)}>{t('waits.count', { n: waiting })}</button>
  {/if}
</div>

{#if notes?.classesProblem}
  <p class="bad" role="status">{t('fleet.classes_problem', { problem: shown(notes.classesProblem) ?? '' })}</p>
{/if}
{#if notes?.remoteError}
  <p class="warn">{t('fleet.remote_error', { error: shown(notes.remoteError) ?? '' })}</p>
{/if}
{#if notes && !notes.localRead}
  <p class="muted">{t('fleet.local_not_read')}</p>
{/if}
{#if app.guards?.torn}
  <p class="warn">{t('guard.note')}</p>
{/if}
{#if app.failure}
  <p class="warn" role="status">{t('phase.failed', { message: shown(app.failure) ?? '' })}</p>
{/if}

{#if rows.length === 0}
  <p class="muted">{app.onlyRed && !app.onlyWaiting ? t('fleet.empty_red') : t('fleet.empty')}</p>
{:else}
  <ul class="rows">
    {#each rows as row (row.key)}
      {@const local = localWords(row, t)}
      {@const ci = ciWords(row, t)}
      <li>
        <button type="button" class="row" data-open={row.key} onclick={() => void app.open(row.key)}>
          <span class="what">
            <strong translate="no">{shown(row.name)}</strong>
            <small>{local.label}{#if waits(row)}{' · '}<span class="warn" data-waits>{t('waits.word')}</span>{:else if refusedFor(app.guards, row)}{' · '}<span class="warn" data-refused>{t('why.word')}</span>{:else if restartedFor(row, app.released) !== null}{' · '}<span data-restarted>{t('waits.restarted')}</span>{/if}</small>
          </span>
          <span class="state"><ToneView tone={ci.tone} label={ci.label} /></span>
          <span class="arrow" aria-hidden="true">›</span>
        </button>
      </li>
    {/each}
  </ul>
{/if}

<p class="muted small">
  {#if fleet}{t('fleet.count', { shown: rows.length, total: fleet.repos.length })}.{/if}
  {t('mobile.partial')}
  {#if notes && notes.excluded > 0}<span data-excluded>{t(excludedKey(notes.excluded), { n: notes.excluded })}</span>{/if}
</p>

<style>
  .find {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    padding-block: 0.25rem 1rem;
  }
  .search {
    flex: 1 1 10rem;
    min-inline-size: 0;
  }
  .choice[aria-pressed='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
  }
</style>
