<script lang="ts">
  // The functions and classes of the repository, below the files of the editor: a tree with a filter, and beside it what
  // the engine says of the chosen one. It writes nothing; a new test case of a function is the editor's to make. The sources are read when the section is opened, not before: for a
  // large repository that takes the engine many seconds.
  import '../lib/i18n-code';
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { caseOf, codeFrom, codeTree, countNodes, signature, specState, type CaseStart, type CodeList, type CodeNode, type CodeStatus, type CodeView } from '../lib/code';
  import { treeKey, visibleNodes } from '../lib/editor';
  import type { Key } from '../lib/i18n';
  import { getFormats } from '../lib/format';
  import { shown } from '../lib/model';
  import { sourceLink } from '../lib/usage';

  // `taken`: the ids of the test cases there are. `onnew`: the person wants a test case of the chosen function.
  let {
    app,
    key,
    t,
    taken,
    onnew,
  }: {
    app: App;
    key: string;
    t: (key: Key, params?: Record<string, string | number>) => string;
    taken: readonly string[];
    onnew: (from: CaseStart) => void;
  } = $props();

  /** With so few matches the tree opens them all: the person looks for one name. */
  const OPEN_ALL = 200;
  const id = $props.id();
  const formats = getFormats();

  let open = $state(false);
  let code = $state.raw<CodeList | null>(null);
  let status = $state<CodeStatus>('reading');
  let round = $state(0);
  /** The round `code` was read in. */
  let readIn = -1;

  $effect(() => {
    void round;
    if (!open) return;
    const abort = new AbortController();
    void untrack(() => read(abort.signal));
    return () => abort.abort();
  });

  async function read(signal: AbortSignal): Promise<void> {
    if (code !== null && readIn === round) return; // opened again: what was read stays until it is asked for anew
    readIn = round;
    status = 'reading';
    code = null;
    while (!signal.aborted) {
      const answer = await app.targets(key, signal).then(codeFrom, (): CodeStatus => 'failed');
      if (signal.aborted) return;
      if (answer === 'reading') continue; // the hub waited for the engine as long as a request may
      if (typeof answer === 'string') status = answer;
      else code = answer;
      return;
    }
  }

  let as = $state<CodeView['as']>('classes');
  let internal = $state(false);
  let filter = $state('');
  const tree = $derived(code ? codeTree(code.targets, { as, internal, filter }) : []);
  const found = $derived(countNodes(tree));

  // What the person opened or closed; what nobody touched is closed, or open while a filter leaves few.
  let touched = $state<Record<string, boolean>>({});
  const openAll = $derived(filter.trim() !== '' && found <= OPEN_ALL);
  const expanded = (node: string): boolean => touched[node] ?? openAll;
  const rows = $derived(visibleNodes(tree, expanded));

  let chosen = $state<string | null>(null);
  const at = $derived(rows.find((v) => v.node.key === chosen) ?? null);
  const current = $derived(at?.node.key ?? rows[0]?.node.key ?? null);
  const node = $derived(at && at.node.kind !== 'module' ? at.node : null);
  let treeEl: HTMLElement | undefined = $state();

  function toggle(of: CodeNode): void {
    if (of.children.length > 0) touched = { ...touched, [of.key]: !expanded(of.key) };
  }

  async function onKey(event: KeyboardEvent, of: CodeNode): Promise<void> {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle(of);
      return;
    }
    const to = treeKey(rows, of.key, event.key, expanded);
    if (!to) return;
    event.preventDefault();
    if (to.expand) touched = { ...touched, [to.expand]: true };
    if (to.collapse) touched = { ...touched, [to.collapse]: false };
    if (to.focus) {
      chosen = to.focus;
      await tick();
      treeEl?.querySelector<HTMLElement>(`[data-key="${CSS.escape(to.focus)}"]`)?.focus();
    }
  }

  function kindWord(of: CodeNode): string {
    const role = of.target?.role;
    return t(of.kind === 'class' && (role === 'object' || role === 'type') ? `code.kind.${role}` : `code.kind.${of.kind}`);
  }

  // The line on GitHub, when the page of this repository was read and says which commit is checked out.
  const repo = $derived(app.openKey === key ? (app.repo?.repo ?? null) : null);
</script>

<details class="code" bind:open>
  <summary><h2 id="{id}-heading">{t('code.heading')}</h2></summary>
  <p class="muted">{t('code.intro')}</p>
  {#if code === null}
    {#if status === 'reading'}
      <p class="muted" role="status">{t('code.reading')}</p>
    {:else}
      <p role="status">{t(`code.status.${status}`)}</p>
      <button type="button" onclick={() => (round += 1)}>{t('code.again')}</button>
    {/if}
  {:else if code.targets.length === 0}
    <p role="status">{t('code.empty')}</p>
    <button type="button" onclick={() => (round += 1)}>{t('code.again')}</button>
  {:else}
    <div class="tools">
      <label data-hint={t('hint.form.code.filter')}>{t('code.filter')} <input type="search" bind:value={filter} autocomplete="off" spellcheck="false" /></label>
      <fieldset data-hint={t('hint.form.code.as')}>
        <legend>{t('code.as')}</legend>
        <label><input type="radio" name="{id}-as" value="classes" bind:group={as} /> {t('code.as.classes')}</label>
        <label><input type="radio" name="{id}-as" value="tables" bind:group={as} /> {t('code.as.tables')}</label>
      </fieldset>
      <label data-hint={t('hint.form.code.internal')}><input type="checkbox" bind:checked={internal} /> {t('code.internal')}</label>
      <button type="button" onclick={() => (round += 1)}>{t('code.again')}</button>
      <span class="muted" role="status">{found > 0 ? t('code.found', { n: formats().number(found) }) : t('code.none')}</span>
    </div>
    <div class="panes">
      {#if rows.length > 0}
        <ul class="tree" role="tree" aria-label={t('code.tree')} bind:this={treeEl}>
          {#each rows as v (v.node.key)}
            {@const n = v.node}
            {@const state = n.target && n.kind !== 'class' ? specState(n.target) : null}
            <li
              role="treeitem"
              data-key={n.key}
              aria-level={v.level}
              aria-setsize={v.setsize}
              aria-posinset={v.posinset}
              aria-expanded={n.children.length > 0 ? expanded(n.key) : undefined}
              aria-selected={n.key === chosen}
              tabindex={n.key === current ? 0 : -1}
              class={['node', n.kind]}
              style:--level={v.level}
              onclick={() => {
                chosen = n.key;
                toggle(n);
              }}
              onfocus={() => (chosen = n.key)}
              onkeydown={(e) => void onKey(e, n)}
            >
              <span class="twisty" aria-hidden="true">{n.children.length > 0 ? (expanded(n.key) ? '▾' : '▸') : ''}</span>
              <span class="mono" translate="no">{shown(n.label)}</span>
              {#if n.kind === 'class'}<span class="muted mark">{kindWord(n)}</span>{/if}
              {#if n.target && !n.target.public && n.kind === 'function'}<span class="muted mark">{t('code.internal_word')}</span>{/if}
              {#if state === 'red'}<span class="bad mark">{t('code.mark.red')}</span>{:else if state === 'none'}<span class="muted mark">{t('code.mark.none')}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
      <div class="what">
        {#if node}
          {@const target = node.target ?? node.member?.of}
          {@const line = node.target?.line ?? node.member?.line ?? 0}
          {@const place = `${shown(target?.file ?? '') ?? ''}:${line}`}
          {@const link = repo && target ? sourceLink(repo, target.file, line) : null}
          <h3 class="mono" translate="no">{shown(signature(node))}</h3>
          <dl>
            <dt>{t('code.where')}</dt>
            <dd>
              {kindWord(node)},
              <span class="mono" translate="no">{#if link}<a href={link} target="_blank" rel="noopener noreferrer">{place}</a>{:else}{place}{/if}</span>
            </dd>
            {#if node.target?.reason}
              <dt>{t('code.reason')}</dt>
              <dd>{t(`code.reason.${node.target.reason}`)}</dd>
            {/if}
            {#if node.target?.constructor_}
              <dt>{t('code.constructor')}</dt>
              <dd class="mono" translate="no">{shown(node.target.constructor_)}</dd>
            {/if}
            {#if node.target && node.target.extends.length > 0}
              <dt>{t('code.extends')}</dt>
              <dd class="mono" translate="no">{shown(node.target.extends.join(', '))}</dd>
            {/if}
            {#if node.target}
              <dt>{t('code.specs')}</dt>
              <dd>
                {#if node.target.specs.length === 0}
                  {t('code.specs.none')}
                {:else}
                  <ul class="specs">
                    {#each node.target.specs as s, i (i)}
                      <li>
                        <span class="mono" translate="no">{shown(s.file)}</span>:
                        <span class={{ bad: s.status === 'fail' }}>{t(s.status ? `code.spec.${s.status}` : 'code.spec.never')}</span>{#if s.stale}, {t('code.spec.stale')}{/if}
                      </li>
                    {/each}
                  </ul>
                {/if}
              </dd>
            {/if}
          </dl>
          {@const from = caseOf(node, taken)}
          {#if from}
            <p><button type="button" onclick={() => onnew(from)}>{t('code.new_case')}</button></p>
          {:else if node.kind !== 'class'}
            <p class="muted">{t(node.kind === 'method' ? 'code.no_case.method' : 'code.no_case.internal')}</p>
          {/if}
        {:else}
          <p class="muted">{t('code.pick')}</p>
        {/if}
      </div>
    </div>
    {#if code.omitted > 0}<p class="muted">{t('code.omitted', { n: formats().number(code.omitted) })}</p>{/if}
    <p class="muted keys">{t('code.keys')}</p>
  {/if}
</details>

<style>
  .code {
    margin-block-start: 1rem;
    border-block-start: 1px solid var(--line);
    padding-block-start: 0.5rem;
  }
  summary {
    cursor: pointer;
  }
  summary h2 {
    display: inline;
    font-size: 1rem;
  }
  h3 {
    font-size: 1rem;
    margin: 0 0 0.5rem;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0.35rem 0;
  }
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .mono {
    font-family: var(--mono);
    overflow-wrap: anywhere;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-block: 0.5rem;
  }
  fieldset {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    float: inline-start;
    margin-inline-end: 0.75rem;
    padding: 0;
  }
  input[type='search'] {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.4rem;
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  button:hover {
    border-color: var(--accent);
  }
  .panes {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 1rem;
    align-items: start;
  }
  .tree {
    list-style: none;
    margin: 0;
    padding: 0.25rem;
    max-block-size: 32rem;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--surface);
  }
  .node {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.4rem;
    padding: 0.15rem 0.4rem 0.15rem calc(0.4rem + (var(--level) - 1) * 1rem);
    border-radius: 4px;
    cursor: pointer;
    outline-offset: -2px;
  }
  .node:hover {
    background: var(--surface-2);
  }
  .node[aria-selected='true'] {
    background: var(--surface-2);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .node:focus-visible {
    outline: 2px solid var(--focus);
  }
  .twisty {
    inline-size: 1ch;
    color: var(--muted);
  }
  .mark,
  .keys {
    font-size: 0.85em;
  }
  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 0.3rem 1rem;
    margin: 0;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
  }
  .specs {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  a {
    color: var(--accent);
  }
  @media (width < 50rem) {
    .panes,
    dl {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
