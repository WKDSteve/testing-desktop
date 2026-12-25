<script lang="ts">
  // Single runs, the newest first: a table, and on a narrow page one block per run with the name of each value beside
  // it. The repository leads to its page, the commit to GitHub, a machine to its page.
  import { getFormats } from '../lib/format';
  import type { Key } from '../lib/i18n';
  import { MACHINES_DICTIONARIES } from '../lib/i18n-machines';
  import { commitLink, runTone, UNKNOWN_MACHINE, type MachineRun } from '../lib/machineHistory';
  import { labelOf } from '../lib/machines';
  import { shown } from '../lib/model';
  import { lengthOf } from '../lib/runWords';
  import type { RunList } from '../lib/runList.svelte';
  import type { Reader } from '../lib/reader.svelte';
  import Tone from './Tone.svelte';

  let {
    app,
    list,
    of,
    t,
  }: {
    app: Reader;
    list: RunList;
    /** What the page is about: the column of it is left out. */
    of: 'machine' | 'repo';
    t: (key: Key, params?: Record<string, string | number>) => string;
  } = $props();

  const formats = getFormats();
  /** Where it was started, only when that was another machine: a column only when a row has something to say. */
  const elsewhere = $derived(list.runs.some((r) => r.startedFrom !== null));

  const kind = (word: string): string => {
    const key = `machines.run.${word}`;
    return key in MACHINES_DICTIONARIES.en ? t(key as Key) : (shown(word) ?? '');
  };
  const named = (id: string): string => (id === UNKNOWN_MACHINE ? t('machines.unnamed') : (shown(labelOf(app.machines, id)) ?? ''));
  const rowOf = (repo: string | null) => (repo === null ? undefined : app.fleet?.repos.find((r) => r.name === repo));
  const link = (r: MachineRun): string | null => commitLink(rowOf(r.repo)?.ci_remote?.repo, r.sha);

  function openRepo(key: string): void {
    app.hideMachines();
    void app.open(key);
  }
</script>

{#snippet cell(name: Key)}<span class="name" aria-hidden="true">{t(name)}:</span>{/snippet}

{#if list.runs.length > 0}
  <div class="box">
    <!-- The roles are said again: drawn as blocks on a narrow page, a table is none any more for some browsers. -->
    <!-- svelte-ignore a11y_no_redundant_roles -->
    <table role="table">
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">{t(of === 'machine' ? 'machines.col.repo' : 'machines.col.machine')}</th>
          <th role="columnheader" scope="col">{t('machines.col.commit')}</th>
          <th role="columnheader" scope="col">{t('machines.col.kind')}</th>
          <th role="columnheader" scope="col">{t('machines.col.verdict')}</th>
          <th role="columnheader" scope="col">{t('machines.col.end')}</th>
          <th role="columnheader" scope="col" class="n">{t('machines.col.length')}</th>
          {#if elsewhere}<th role="columnheader" scope="col">{t('machines.col.from')}</th>{/if}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {#each list.runs as r, i (i)}
          {@const row = rowOf(r.repo)}
          {@const commit = link(r)}
          <tr role="row">
            <th role="rowheader" scope="row" translate="no">
              {#if of === 'repo'}
                {@const id = r.machine ?? UNKNOWN_MACHINE}
                <button type="button" class="link" onclick={() => app.showMachine(id)}>{named(id)}</button>
              {:else if row}
                <button type="button" class="link" onclick={() => openRepo(row.key)}>{shown(r.repo)}</button>
              {:else}
                {shown(r.repo) ?? '–'}
              {/if}
            </th>
            <td role="cell" translate="no" class="mono">
              {@render cell('machines.col.commit')}{#if commit}<a href={commit} target="_blank" rel="noopener noreferrer">{r.sha?.slice(0, 7)}</a>{:else}{shown(r.sha)?.slice(0, 12) ?? '–'}{/if}
            </td>
            <td role="cell">{@render cell('machines.col.kind')}{kind(r.kind)}</td>
            <td role="cell">{@render cell('machines.col.verdict')}<Tone tone={runTone(r.verdict)} label={shown(r.verdict)?.toUpperCase() ?? '–'} /></td>
            <td role="cell">{@render cell('machines.col.end')}{r.at ? formats().moment(r.at) : '–'}</td>
            <td role="cell" class="n">{@render cell('machines.col.length')}{r.durationS === null ? '–' : lengthOf(r.durationS, t)}</td>
            {#if elsewhere}<td role="cell" translate="no" class:none={r.startedFrom === null}>{@render cell('machines.col.from')}{r.startedFrom ? named(r.startedFrom) : '–'}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{:else if list.status === 'ok'}
  <p class="muted">{t('machines.runs_none')}</p>
{/if}

<p class="muted" role="status">{#if list.busy}{t('machines.runs_loading')}{/if}</p>
{#if list.failure}
  <p class="problem" role="alert">{t('machines.read_failed', { message: shown(list.failure) ?? '' })}</p>
{:else if list.status !== null && list.status !== 'ok'}
  <p class="problem" role="alert">{t(`machines.runs_status.${list.status}` as Key)}</p>
{/if}
{#if list.next !== null}
  <button type="button" class="more" aria-busy={list.busy} onclick={() => void list.more()}>{t('machines.more')}</button>
{/if}

<style>
  .box {
    container-type: inline-size;
  }
  table {
    inline-size: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: start;
    vertical-align: baseline;
    padding: 0.35rem 0.6rem 0.35rem 0;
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
    padding-inline-end: 1.25rem;
  }
  .name {
    display: none;
    margin-inline-end: 0.35rem;
    color: var(--muted);
    font-family: var(--font, inherit);
  }
  .muted {
    color: var(--muted);
  }
  .problem {
    color: var(--bad);
  }
  p {
    margin: 0.4rem 0;
  }
  .link {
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
  .more {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.35rem 0.75rem;
    font: inherit;
    cursor: pointer;
  }
  .more:hover {
    border-color: var(--accent);
  }
  @container (inline-size < 40rem) {
    table,
    tbody,
    tr,
    tbody th,
    td {
      display: block;
    }
    thead {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    tr {
      border-block-end: 1px solid var(--line);
      padding-block: 0.4rem;
    }
    tbody th,
    td,
    td.n {
      border: 0;
      padding: 0.05rem 0;
      text-align: start;
    }
    /* a value that is not there needs no line of its own here */
    td.none {
      display: none;
    }
    .name {
      display: inline;
    }
  }
</style>
