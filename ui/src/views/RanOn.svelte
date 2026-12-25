<script lang="ts">
  // On the page of a repository: which machines its runs were on, and the newest of them, narrowed to one machine when
  // asked. Nothing is shown when the engine cannot say (it keeps no history).
  import { untrack } from 'svelte';
  import '../lib/i18n-machines';
  import { getFormats } from '../lib/format';
  import type { Key } from '../lib/i18n';
  import { UNKNOWN_MACHINE } from '../lib/machineHistory';
  import { hasHistory } from '../lib/machines';
  import { shown } from '../lib/model';
  import type { Reader } from '../lib/reader.svelte';
  import { timeOf } from '../lib/runWords';
  import RunTable from './RunTable.svelte';

  let { app, repo, t }: { app: Reader; repo: string; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const formats = getFormats();
  const list = untrack(() => app.machineRunList());
  const view = $derived(app.machines && hasHistory(app.machines) ? app.machines : null);
  let machine = $state('');

  const rows = $derived.by(() => {
    if (!view) return [];
    const all = [...view.machines, ...view.former].map((m) => ({ id: m.id, label: m.label, history: m.history }));
    if (view.unknown) all.push({ id: UNKNOWN_MACHINE, label: t('machines.unnamed'), history: view.unknown });
    return all.flatMap((m) => {
      const on = m.history?.repos.find((r) => r.repo === repo);
      return on ? [{ id: m.id, label: m.label, ...on }] : [];
    });
  });

  $effect(() => {
    if (app.machines === null && !app.machinesBusy && app.machinesFailure === null) void app.readMachines();
  });
  const known = $derived(rows.length > 0);
  $effect(() => {
    void app.machinesAsked;
    if (!known) return;
    void list.ask({ repo, ...(machine ? { machine } : {}) });
    return () => list.stop();
  });
</script>

{#if known && view}
  <h2>{t('machines.ran_on')}</h2>
  <p class="muted">{view.days === 1 ? t('machines.over_today') : t('machines.over', { n: view.days ?? 1 })}</p>
  <ul>
    {#each rows as r (r.id)}
      <li>
        <button type="button" translate="no" onclick={() => app.showMachine(r.id)}>{shown(r.label)}</button>
        <span class="muted">{t('machines.ran_on_row', { n: formats().number(r.runs), time: timeOf(r.busySeconds, t), red: formats().number(r.red) })}</span>
      </li>
    {/each}
  </ul>
  <h3>{t('machines.runs_last')}</h3>
  {#if rows.length > 1}
    <label data-hint={t('hint.form.machines.machine')}>
      {t('machines.col.machine')}
      <select bind:value={machine}>
        <option value="">{t('machines.machines_all')}</option>
        {#each rows as r (r.id)}<option value={r.id} translate="no">{shown(r.label)}</option>{/each}
      </select>
    </label>
  {/if}
  <RunTable {app} {list} of="repo" {t} />
{/if}

<style>
  h2 {
    font-size: 1rem;
    margin: 1.25rem 0 0.4rem;
  }
  h3 {
    font-size: 0.9rem;
    margin: 0.75rem 0 0.25rem;
  }
  ul {
    margin: 0;
    padding-inline-start: 1.1rem;
  }
  p {
    margin: 0.25rem 0;
  }
  .muted {
    color: var(--muted);
  }
  button {
    padding: 0;
    min-block-size: 1.5rem;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  select {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    min-block-size: 2.25rem;
    padding: 0.2rem 0.6rem;
    font: inherit;
  }
</style>
