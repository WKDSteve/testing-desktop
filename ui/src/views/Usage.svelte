<script lang="ts">
  // On the page of a repository, on the PC only: the functions that ran and that no spec names, each number at its
  // machine and the time that machine counted. The order and what names a function are the engine's (lib/usage.ts).
  // Without counts (nothing recorded, no runtime-analysis.nvim, an older engine) there is no such section and no word
  // about it.
  import '../lib/i18n-usage';
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { getFormats } from '../lib/format';
  import { handTask, type Handed } from '../lib/handTask';
  import type { Key } from '../lib/i18n';
  import { taskIntent } from '../lib/intent';
  import { shown } from '../lib/model';
  import type { RepoDoc } from '../lib/contract';
  import { sourceLink, usageFindingFrom, usageFrom, type Usage, type UsageFunction } from '../lib/usage';

  let { app, key, repo, t }: { app: App; key: string; repo: RepoDoc['repo']; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const PAGE = 10;
  const id = $props.id();
  const formats = getFormats();
  let usage = $state.raw<Usage | null>(null);
  let strict = $state(false);
  let most = $state(PAGE);
  let body: HTMLElement | undefined = $state();
  // "Make a task": the function asked last, and what came of it. `text` is shown when the clipboard refused it.
  let handed = $state<(Handed & { id: string; text: string; busy: boolean }) | null>(null);
  let alive = true;

  $effect(() => {
    const abort = new AbortController();
    untrack(() => app.usage(key, abort.signal)).then(
      (doc) => {
        if (!abort.signal.aborted) usage = usageFrom(doc);
      },
      () => {}, // no section, as without counts
    );
    return () => {
      alive = false;
      abort.abort();
    };
  });

  const all = $derived(usage?.functions.filter((f) => strict || f.namedBy === 'none') ?? []);
  const rows = $derived(all.slice(0, most));
  const omitted = $derived(usage ? usage.omitted.none + (strict ? usage.omitted.name : 0) : 0);

  function perSession(n: number): string {
    return n > 0 && n < 0.01 ? `< ${formats().number(0.01, 2)}` : formats().number(n, 2);
  }

  async function more(): Promise<void> {
    const first = rows.length;
    most += PAGE;
    await tick();
    // the button may be gone now: the keyboard goes on at the first new row
    body?.querySelectorAll<HTMLButtonElement>('button.task')[first]?.focus();
  }

  async function makeTask(f: UsageFunction): Promise<void> {
    if (handed?.busy) return;
    const say = (said: Key, bad: boolean, busy = false): void => void (handed = { id: f.id, said, bad, busy, show: false, text: '' });
    say('usage.task.asking', false, true);
    const answer = await app.usageFinding(key, f.id).then(usageFindingFrom, () => 'failed');
    // another page by now: nothing is put on the clipboard behind the person's back
    if (!alive) return;
    if (typeof answer === 'string') return say(answer === 'refused' ? 'usage.task.refused' : 'usage.task.failed', true);
    const text = taskIntent(answer);
    if (text === null) return say('usage.task.refused', true);
    handed = { id: f.id, text, busy: false, ...(await handTask(app, text)) };
  }
</script>

{#snippet cell(name: string)}<span class="name" aria-hidden="true">{name}:</span>{/snippet}

{#if usage}
  <h2 id="{id}-heading">{t('usage.heading')}</h2>
  <p class="muted">{t('usage.intro')}</p>
  <label data-hint={t('hint.form.usage.strict')}><input type="checkbox" bind:checked={strict} /> {t('usage.strict')}</label>
  {#if rows.length > 0}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (a region that scrolls is reached by the keyboard) -->
    <div class="box" role="region" tabindex="0" aria-labelledby="{id}-heading">
      <!-- The roles are said again: drawn as blocks on a narrow page, a table is none any more for some browsers. -->
      <!-- svelte-ignore a11y_no_redundant_roles -->
      <table role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">{t('usage.col.function')}</th>
            {#each usage.machines as m (m.name)}
              <th role="columnheader" scope="col">
                <span translate="no">{shown(m.name)}</span>
                <span class="span">{t('usage.span', { from: formats().day(m.from), to: formats().day(m.to), n: formats().number(m.sessions) })}</span>
              </th>
            {/each}
            <th role="columnheader" scope="col">{t('usage.col.task')}</th>
          </tr>
        </thead>
        <tbody role="rowgroup" bind:this={body}>
          {#each rows as f (f.id)}
            {@const link = sourceLink(repo, f.file, f.line)}
            {@const at = `${shown(f.file) ?? ''}:${f.line}`}
            {@const said = handed?.id === f.id ? handed : null}
            <tr role="row">
              <th role="rowheader" scope="row">
                <span class="mono" translate="no">{shown(f.name)}</span>
                <span class="where mono" translate="no">{#if link}<a href={link} target="_blank" rel="noopener noreferrer">{at}</a>{:else}{at}{/if}</span>
                {#if f.namedBy === 'name'}<span class="where">{t('usage.name_only')}</span>{/if}
              </th>
              {#each usage.machines as m (m.name)}
                {@const run = f.runs.get(m.name)}
                <td role="cell">
                  {@render cell(shown(m.name) ?? '')}
                  {#if !run}
                    <span class="muted">{t('usage.unwatched')}</span>
                  {:else if run.calls === 0}
                    <span class="muted">{t('usage.zero')}</span>
                  {:else}
                    {#if run.perSession !== null}{t('usage.per_session', { n: perSession(run.perSession) })}{/if}
                    <span class="muted">{t('usage.runs', { n: formats().number(run.calls) })}</span>
                  {/if}
                </td>
              {/each}
              <td role="cell">
                <button type="button" class="task" aria-label="{t('findings.task')} {shown(f.name)}" aria-describedby="{id}-hint" aria-busy={said?.busy ?? false} onclick={() => void makeTask(f)}>{t('findings.task')}</button>
                <!-- Beside the button, never in it: what happened, and what to do next in the other app. -->
                <span class="said" class:bad={said?.bad} role="status">{said ? t(said.said) : ''}</span>
                {#if said?.show}
                  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                  <pre translate="no" tabindex="0" aria-label={t('findings.task.text')}>{said.text}</pre>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="muted" id="{id}-hint">{t('findings.task')} {t('findings.task.hint')}</p>
    {#if all.length > rows.length}
      <button type="button" onclick={() => void more()}>{t('usage.more', { n: Math.min(PAGE, all.length - rows.length) })}</button>
    {:else if omitted > 0}
      <p class="muted">{t('usage.omitted', { n: formats().number(omitted) })}</p>
    {/if}
  {:else}
    <p>{t('usage.none')}</p>
  {/if}
  {#each usage.machines.filter((m) => m.unplaced.names > 0) as m (m.name)}
    <p class="muted">{t('usage.unplaced', { machine: shown(m.name) ?? '', names: formats().number(m.unplaced.names), calls: formats().number(m.unplaced.calls) })}</p>
  {/each}
  {#each usage.unread as machine, i (i)}
    <p class="muted">{t('usage.unread', { machine: shown(machine) ?? '' })}</p>
  {/each}
{/if}

<style>
  h2 {
    font-size: 1rem;
    margin: 1.25rem 0 0.4rem;
  }
  p {
    margin: 0.35rem 0;
  }
  .box {
    container-type: inline-size;
    overflow-x: auto;
    margin-block: 0.5rem;
  }
  table {
    inline-size: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: start;
    vertical-align: baseline;
    padding: 0.35rem 1rem 0.35rem 0;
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
  td {
    font-variant-numeric: tabular-nums;
  }
  .span,
  .where,
  .said {
    display: block;
    font-size: 0.85em;
    font-weight: 400;
  }
  /* a long sentence would else take the width of the functions, whose paths may break anywhere */
  .said {
    max-inline-size: 40ch;
  }
  .where,
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .mono,
  pre {
    font-family: var(--mono);
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-block-size: 20rem;
    overflow: auto;
  }
  .name {
    display: none;
    margin-inline-end: 0.35rem;
    color: var(--muted);
  }
  a {
    color: var(--accent);
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    min-block-size: 1.75rem;
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  button:hover {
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
    td {
      border: 0;
      padding: 0.1rem 0;
    }
    .name {
      display: inline;
    }
  }
</style>
