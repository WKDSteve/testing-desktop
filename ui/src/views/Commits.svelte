<script lang="ts">
  // The CI state of the commits a link names (`testing-desktop open --commits`, from a task in tasks-desktop): a modal
  // box over whatever the page shows, so closing it (the button, Esc, the back gesture) leaves the page as it was.
  import '../lib/i18n-commits';
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { askAll, type CommitCi, type CommitRow } from '../lib/commits';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';
  import type { CommitName } from '../lib/runlink';
  import Tone from './Tone.svelte';

  let { app, commits, t }: { app: App; commits: readonly CommitName[]; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const id = $props.id();
  let dialog: HTMLDialogElement | undefined = $state();
  let rows = $state<CommitRow[]>([]);
  // The reading that counts: what an earlier one still answers is dropped.
  let reading = 0;
  const read = $derived(rows.filter((r) => r.ci.kind !== 'asking').length);

  async function ask(names: readonly CommitName[]): Promise<void> {
    const mine = ++reading;
    rows = names.map((c) => ({ ...c, ci: { kind: 'asking' } }));
    await askAll(
      names,
      app.fleet?.repos ?? [],
      (key, sha) => (mine === reading ? app.commitCi(key, sha) : Promise.reject(new Error('dropped'))),
      (index, ci) => {
        const row = rows[index];
        if (mine === reading && row) row.ci = ci;
      },
    );
  }

  $effect(() => {
    const names = commits;
    untrack(() => void ask(names));
    // closed: nothing more is asked
    return () => void reading++;
  });
  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });

  function word(ci: Extract<CommitCi, { kind: 'ok' }>): string {
    if (ci.refused) return t('why.word');
    if (ci.state === 'no_run' || ci.state === 'no_github' || ci.state === 'cancelled') return t(`commits.${ci.state}`);
    return t(`tone.${ci.tone}`);
  }
</script>

<dialog bind:this={dialog} class="commits" aria-labelledby="{id}-heading" onclose={() => app.closeCommits()}>
  <h2 id="{id}-heading">{t('commits.heading')}</h2>
  <p class="muted">{t('commits.intro')}</p>
  <p class="muted" role="status">{read < rows.length ? t('commits.busy', { n: read, total: rows.length }) : t('commits.done', { total: rows.length })}</p>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (a region that scrolls is reached by the keyboard) -->
  <div class="scroll" role="region" tabindex="0" aria-labelledby="{id}-heading">
    <table>
      <thead>
        <tr>
          <th scope="col">{t('col.repo')}</th>
          <th scope="col">{t('commits.commit')}</th>
          <th scope="col">{t('commits.state')}</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as row (`${row.repo}:${row.sha}`)}
          <tr>
            <th scope="row" translate="no">{shown(row.repo)}</th>
            <td><code translate="no" title={row.sha}>{row.sha.slice(0, 10)}</code></td>
            <td>
              {#if row.ci.kind === 'ok'}
                <Tone tone={row.ci.tone} label={word(row.ci)} link={row.ci.link} />
                {#if row.ci.systems.length > 0}
                  <span class="muted systems">{row.ci.systems.map((s) => `${s.system} ${t(`tone.${s.tone}`)}`).join(' · ')}</span>
                {/if}
              {:else if row.ci.kind === 'asking'}
                <span class="muted">{t('commits.asking')}</span>
              {:else if row.ci.kind === 'failed'}
                <span class="bad">{t('commits.failed', { message: shown(row.ci.message) ?? '' })}</span>
              {:else}
                <span class="muted">{t(`commits.${row.ci.kind}`)}</span>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <form method="dialog" class="answers">
    <!-- not `disabled`: the button that was just pressed would lose the focus -->
    <button type="button" aria-disabled={read < rows.length} onclick={() => read === rows.length && void ask(commits)}>{t('commits.again')}</button>
    <!-- svelte-ignore a11y_autofocus -->
    <button type="submit" autofocus>{t('commits.close')}</button>
  </form>
</dialog>

<style>
  .commits {
    inline-size: min(52rem, calc(100vw - 2rem));
    box-sizing: border-box;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--bg);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  /* Without both rules a scroll over the backdrop or inside the box scrolls the page behind it. */
  .commits::backdrop {
    background: var(--backdrop);
    overflow: hidden;
  }
  @supports (overscroll-behavior: contain) {
    .commits:modal,
    .commits::backdrop {
      overscroll-behavior: contain;
    }
  }
  h2 {
    margin-block-start: 0;
  }
  p {
    margin: 0.25rem 0;
  }
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .scroll {
    overflow: auto;
    max-block-size: 60vh;
    margin-block: 0.75rem;
  }
  table {
    inline-size: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: start;
    vertical-align: baseline;
    padding: 0.35rem 0.6rem;
    border-block-end: 1px solid var(--line);
  }
  thead th {
    color: var(--muted);
    font-weight: 600;
  }
  /* On one line, as in the fleet: a name may otherwise break after its hyphen, and the table scrolls sideways. */
  tbody th {
    white-space: nowrap;
  }
  .systems {
    display: block;
    font-size: 0.85em;
  }
  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    justify-content: flex-end;
  }
  .answers button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .answers button:hover:not([aria-disabled='true']) {
    border-color: var(--accent);
  }
  .answers button[aria-disabled='true'] {
    color: var(--muted);
    cursor: default;
  }
</style>
