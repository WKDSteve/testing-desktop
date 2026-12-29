<script lang="ts">
  // The editor of the test cases of one repository: on the left the tree of its files (test cases, modules, run lists
  // with the cases they run), on the right the file that is open. Every change is one call of the hub, which writes the
  // file through its core; the page shows what the hub answers. Keys of the tree (the APG tree pattern): Up and Down
  // walk, Right and Left open and close, Home and End, Enter opens the file, F2 renames, Delete deletes, Alt+Up and
  // Alt+Down move a case within its list. The context menu (right click, the context key, Shift+F10) offers the same.
  import ContextMenu from 'appkit-ui/ContextMenu.svelte';
  import { contextTarget, ContextRegistry, type ContextEntry } from 'appkit-ui/contextmenu';
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { CaseStart } from '../lib/code';
  import { diffLines, docLines, fileName, isId, kindOf, treeKey, treeOf, visibleNodes, type FileKind, type TreeNode } from '../lib/editor';
  import type { Editor } from '../lib/editor.svelte';
  import type { Key } from '../lib/i18n';
  // the words of the editor come with its chunk, not with the start of the page
  import '../lib/i18n-editor';
  import { shown } from '../lib/model';
  import CaseFile from './CaseFile.svelte';
  import Confirm from './Confirm.svelte';

  // `app`: the hub's page. The web variant has none: it names the folder (`name`) and says where the way back goes (`leave`).
  let {
    app,
    editor,
    t,
    name = null,
    leave = null,
  }: {
    app: App | null;
    editor: Editor;
    t: (key: Key, params?: Record<string, string | number>) => string;
    name?: string | null;
    leave?: { label: string; go: () => void } | null;
  } = $props();

  const MODULE_ENGINES = ['browser', 'webview', 'desktop'] as const;

  const repoName = $derived(name ?? app?.fleet?.repos.find((r) => r.key === editor.key)?.name ?? editor.key);
  const way = $derived(leave ?? (app ? { label: t('step.back_repo'), go: () => app.hideEditor() } : null));

  // Which groups and lists are open; the groups are open at the start.
  let closed = $state<Record<string, boolean>>({});
  const expanded = (key: string): boolean => (key.startsWith('group:') ? !closed[key] : closed[key] === false);
  function setOpen(key: string, open: boolean): void {
    closed = { ...closed, [key]: !open };
  }

  const tree = $derived(editor.rows ? treeOf(editor.rows, editor.members) : []);
  const shownNodes = $derived(visibleNodes(tree, expanded));
  let focusKey = $state<string | null>(null);
  const current = $derived(shownNodes.find((v) => v.node.key === focusKey)?.node.key ?? shownNodes[0]?.node.key ?? null);
  let treeEl: HTMLElement | undefined = $state();

  async function focusNode(key: string): Promise<void> {
    focusKey = key;
    await tick();
    treeEl?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
  }

  // The form above the tree: a new file or a rename. It hands the focus back when it closes. A delete is asked in a box
  // of its own (Confirm.svelte), where Enter keeps the file.
  type Pending =
    // `from`: a case of a function (Code.svelte), which only a child editor can call; its steps are given
    | { kind: 'create'; holds: FileKind; from?: CaseStart }
    | { kind: 'rename'; file: string }
    | { kind: 'delete'; file: string };
  let pending = $state<Pending | null>(null);
  let formId = $state('');
  let formTitle = $state('');
  let formEngine = $state<string>('browser');
  let formTried = $state(false);
  let back: string | null = null;
  /** The button outside the tree that asked; it gets the focus back when the form is given up. */
  let asker: HTMLElement | null = null;
  let formEl: HTMLFormElement | undefined = $state();
  let busy = $state(false);
  /** What was asked for between the closing of the delete box and its answer. */
  let waiting: Pending | null = null;

  async function ask(next: Pending): Promise<void> {
    // one change at a time: a form asked for while the last one is still written would be closed by it
    if (busy) return;
    // The box makes the page inert, so while its question is pending only one moment lets a key through: the browser has
    // closed it and given the focus back, and its `close` event, which carries the answer, is still to come.
    if (pending?.kind === 'delete') {
      waiting = next;
      return;
    }
    back = current;
    pending = next;
    formTried = false;
    const from = next.kind === 'create' ? next.from : undefined;
    asker = from && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    formId = next.kind === 'rename' ? (kindOf(next.file)?.id ?? '') : (from?.id ?? '');
    formTitle = from?.title ?? '';
    formEngine = from ? 'rpc' : 'browser';
    // the engines a case can have are the catalog's: read once, the list offers them as soon as it is there
    if (next.kind === 'create') void editor.catalogFor(formEngine);
    await tick();
    formEl?.querySelector<HTMLElement>('input')?.focus();
  }

  async function endAsk(focus?: string): Promise<void> {
    pending = null;
    const to = focus ?? back;
    if (focus === undefined && asker?.isConnected) asker.focus();
    else if (to) await focusNode(to);
  }

  const caseIds = $derived((editor.rows ?? []).flatMap((r) => (kindOf(r.file)?.kind === 'case' ? [kindOf(r.file)!.id] : [])));
  const idProblem = $derived.by((): Key | null => {
    if (!pending || pending.kind === 'delete') return null;
    if (!isId(formId)) return 'editor.form.id_bad';
    const kind = pending.kind === 'create' ? pending.holds : kindOf(pending.file)?.kind;
    if (!kind) return null;
    const name = fileName(kind, formId).toLowerCase();
    const mine = pending.kind === 'rename' ? pending.file.toLowerCase() : null;
    return editor.rows?.some((r) => r.file.toLowerCase() === name && r.file.toLowerCase() !== mine) ? 'editor.form.id_taken' : null;
  });

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    // what was asked, held: the form may close while the hub answers
    const asked = pending;
    if (!asked || asked.kind === 'delete' || busy) return;
    formTried = true;
    if (idProblem) return;
    const id = formId;
    busy = true;
    try {
      if (asked.kind === 'create') {
        const kind = asked.holds;
        const ok = await editor.create(kind, id, formTitle.trim() || id, kind === 'list' ? '' : formEngine, asked.from?.steps);
        await endAsk(ok ? `file:${fileName(kind, id)}` : undefined);
      } else {
        const kind = kindOf(asked.file)?.kind ?? 'case';
        const ok = await editor.rename(asked.file, id);
        await endAsk(ok ? `file:${fileName(kind, id)}` : undefined);
      }
    } finally {
      busy = false;
    }
  }

  /** The answer to the question before a delete; its box is gone by now. */
  async function deleteAnswer(file: string, yes: boolean): Promise<void> {
    const next = waiting;
    waiting = null;
    if (!yes) {
      if (!next) return endAsk();
      pending = null;
      // the box of the old question goes before the next one opens its own
      await tick();
      return ask(next);
    }
    busy = true;
    try {
      const ok = await editor.remove(file);
      await endAsk(ok ? `group:${kindOf(file)?.kind ?? 'case'}` : undefined);
    } finally {
      busy = false;
    }
  }

  function openNode(node: TreeNode): void {
    if (node.kind === 'member') {
      const file = fileName('case', node.member?.id ?? '');
      if (editor.rows?.some((r) => r.file === file)) void editor.openFile(file);
    } else if (node.file) {
      void editor.openFile(node.file);
    } else if (node.kind === 'group') {
      setOpen(node.key, !expanded(node.key));
    }
  }

  async function moveMember(node: TreeNode, by: number): Promise<void> {
    if (node.kind !== 'member' || !node.file || !node.member) return;
    const to = node.member.index + by;
    if (await editor.moveMember(node.file, node.member.index, to)) await focusNode(`member:${node.file}:${to}`);
  }

  function onTreeKey(event: KeyboardEvent, node: TreeNode): void {
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      if (node.kind !== 'member') return;
      event.preventDefault();
      void moveMember(node, event.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      openNode(node);
      return;
    }
    if (event.key === 'F2' && node.file && node.kind !== 'member' && node.kind !== 'group') {
      event.preventDefault();
      void ask({ kind: 'rename', file: node.file });
      return;
    }
    if (event.key === 'Delete') {
      event.preventDefault();
      if (node.kind === 'member' && node.file && node.member) void editor.removeFromList(node.file, node.member.index);
      else if (node.file && node.kind !== 'group') void ask({ kind: 'delete', file: node.file });
      return;
    }
    const to = treeKey(shownNodes, node.key, event.key, expanded);
    if (!to) return;
    event.preventDefault();
    if (to.expand) setOpen(to.expand, true);
    if (to.collapse) setOpen(to.collapse, false);
    if (to.focus) void focusNode(to.focus);
  }

  // Dragging a case onto a list (to its end, or before one of its cases), or a case of a list to another place in it.
  const DRAG = 'application/x-testing-case';
  let dropKey = $state<string | null>(null);

  function onDragStart(event: DragEvent, node: TreeNode): void {
    if (!event.dataTransfer) return;
    if (node.kind === 'module') {
      // a module goes onto the table of the open case (StepTable), not onto a list
      event.dataTransfer.setData('application/x-testing-module', kindOf(node.file ?? '')?.id ?? '');
      event.dataTransfer.setData('text/plain', node.label);
      event.dataTransfer.effectAllowed = 'copy';
      return;
    }
    const payload =
      node.kind === 'member'
        ? { member: { list: node.file, index: node.member?.index }, file: fileName('case', node.member?.id ?? '') }
        : { file: node.file };
    event.dataTransfer.setData(DRAG, JSON.stringify(payload));
    event.dataTransfer.setData('text/plain', node.label);
    event.dataTransfer.effectAllowed = 'copyMove';
  }

  function dropsOn(node: TreeNode): boolean {
    return node.kind === 'list' || node.kind === 'member';
  }

  function onDragOver(event: DragEvent, node: TreeNode): void {
    if (!dropsOn(node) || !event.dataTransfer?.types.includes(DRAG)) return;
    event.preventDefault();
    dropKey = node.key;
  }

  async function onDrop(event: DragEvent, node: TreeNode): Promise<void> {
    dropKey = null;
    const raw = event.dataTransfer?.getData(DRAG);
    if (!raw || !dropsOn(node)) return;
    event.preventDefault();
    let payload: { file?: string; member?: { list?: string; index?: number } };
    try {
      payload = JSON.parse(raw) as typeof payload;
    } catch {
      return;
    }
    const list = node.file;
    if (!list || !payload.file) return;
    const at = node.kind === 'member' ? node.member?.index : undefined;
    const from = payload.member;
    if (from?.list === list && typeof from.index === 'number') {
      const target = at ?? (editor.members[list]?.length ?? 1) - 1;
      // before the case it is dropped on: from above, that case moved up by one
      const to = from.index < target && at !== undefined ? target - 1 : target;
      await editor.moveMember(list, from.index, to);
      return;
    }
    if (kindOf(payload.file)?.kind === 'case') await editor.addToList(list, payload.file, at);
  }

  // The context menu of the tree: what the keys do, and adding a case to a list.
  const registry = new ContextRegistry();
  const byKey = (key: string | undefined): TreeNode | undefined => shownNodes.find((v) => v.node.key === key)?.node;
  registry.provide('tree-node', (target): ContextEntry[] => {
    const node = byKey(target.id);
    if (!node) return [];
    const out: ContextEntry[] = [];
    if (node.kind === 'group' && node.holds) {
      out.push({ kind: 'action', label: t(`editor.new.${node.holds}` as Key), onselect: () => void ask({ kind: 'create', holds: node.holds as FileKind }) });
      return out;
    }
    out.push({ kind: 'action', label: t('editor.open_file'), shortcut: 'Enter', onselect: () => openNode(node) });
    if (node.kind === 'member' && node.file && node.member) {
      const { index } = node.member;
      const size = editor.members[node.file]?.length ?? 0;
      out.push(
        { kind: 'action', label: t('editor.member.up'), shortcut: 'Alt+ArrowUp', disabled: index === 0, onselect: () => void moveMember(node, -1) },
        { kind: 'action', label: t('editor.member.down'), shortcut: 'Alt+ArrowDown', disabled: index >= size - 1, onselect: () => void moveMember(node, 1) },
        { kind: 'action', label: t('editor.member.remove'), shortcut: 'Delete', onselect: () => void editor.removeFromList(node.file as string, index) },
      );
      return out;
    }
    if (!node.file) return out;
    const file = node.file;
    const open = editor.open;
    if (node.kind === 'module' && open && editor.draft?.['kind'] === 'case') {
      out.push({ kind: 'action', label: t('editor.insert_into', { file: open.file }), onselect: () => void editor.insertModule(kindOf(file)?.id ?? '') });
    }
    if (node.kind === 'case') {
      for (const list of Object.keys(editor.lists)) {
        out.push({ kind: 'action', label: t('editor.add_to', { list: kindOf(list)?.id ?? list }), onselect: () => void editor.addToList(list, file) });
      }
    }
    out.push(
      { kind: 'separator' },
      { kind: 'action', label: t('editor.rename'), shortcut: 'F2', onselect: () => void ask({ kind: 'rename', file }) },
      { kind: 'action', label: t('editor.delete'), shortcut: 'Delete', onselect: () => void ask({ kind: 'delete', file }) },
    );
    return out;
  });

  function nodeLabel(node: TreeNode): string {
    if (node.kind === 'group') return t(`editor.group.${node.holds ?? 'case'}` as Key);
    return node.label;
  }

  function memberMissing(node: TreeNode): boolean {
    return node.kind === 'member' && !editor.rows?.some((r) => r.file === fileName('case', node.member?.id ?? ''));
  }

  /** The question about unsaved changes takes the focus when it shows. */
  function focusFirst(node: HTMLElement): void {
    node.focus();
  }

  // The comparison of the draft with the file as it is now, while the save is refused (`editor.conflict`).
  let comparing = $state(false);
  $effect(() => {
    if (!editor.conflict) comparing = false;
  });
  const diff = $derived(
    comparing && editor.conflict?.theirs ? diffLines(docLines(editor.conflict.theirs.doc), docLines(editor.draft)) : [],
  );

  const status = $derived.by((): string => {
    if (editor.error) {
      const code = editor.error.code;
      return t(`editor.error.${code}` as Key, { message: shown(editor.error.message) ?? '' });
    }
    if (editor.done) return t(`editor.done.${editor.done.what}` as Key, { file: editor.done.file });
    return '';
  });
</script>

<svelte:window
  onbeforeunload={(e) => editor.guardUnload(e)}
  onkeydown={(e) => {
    // Escape closes the form above the tree and gives the focus back to the tree
    if (pending && e.key === 'Escape' && formEl?.contains(document.activeElement)) {
      e.preventDefault();
      void endAsk();
    }
  }}
/>

<section class="editor" aria-labelledby="editor-heading">
  {#if way}<button type="button" class="back" onclick={way.go}>← {way.label}</button>{/if}
  <h1 id="editor-heading">{t('editor.title', { repo: shown(repoName) ?? '' })}</h1>
  <p class={editor.error ? 'bad' : 'muted'} role="status">{status}</p>

  <div class="tools">
    {#each ['case', 'module', 'list'] as const as kind (kind)}
      <button type="button" onclick={() => void ask({ kind: 'create', holds: kind })}>{t(`editor.new.${kind}` as Key)}</button>
    {/each}
  </div>

  {#if pending?.kind === 'delete'}
    {@const file = pending.file}
    <Confirm
      heading={t('editor.delete.ask', { name: file })}
      what={t('editor.delete.what')}
      yes={t('editor.delete.ok')}
      no={t('editor.form.cancel')}
      danger
      onanswer={(yes) => void deleteAnswer(file, yes)}
    />
  {:else if pending}
    <form class="ask" bind:this={formEl} onsubmit={submit}>
      <p class="label">
        {pending.kind === 'create' ? t(`editor.new.${pending.holds}` as Key) : t('editor.rename.of', { name: pending.file })}
      </p>
      {#if pending.kind === 'create' && pending.from}<p class="muted">{t('editor.form.from')}</p>{/if}
      <div class="fields">
        <label data-hint={t('hint.form.editor.id')}>
          {t('editor.form.id')}
          <input
            bind:value={formId}
            required
            spellcheck="false"
            autocomplete="off"
            aria-invalid={formTried && idProblem !== null}
            aria-describedby="editor-id-hint"
          />
        </label>
        {#if pending.kind === 'create'}
          <label data-hint={t('hint.form.editor.title')}>
            {t('editor.form.title')}
            <input bind:value={formTitle} autocomplete="off" />
          </label>
          {#if pending.holds !== 'list' && !pending.from}
            <label data-hint={t('hint.form.editor.engine')}>
              {t('editor.form.engine')}
              <select bind:value={formEngine}>
                {#each pending.holds === 'module' ? MODULE_ENGINES : editor.engines as engine (engine)}
                  <option value={engine}>{engine}</option>
                {/each}
              </select>
            </label>
          {/if}
        {/if}
      </div>
      <p id="editor-id-hint" class={formTried && idProblem ? 'bad' : 'muted'}>
        {formTried && idProblem ? t(idProblem) : t('editor.form.id_hint')}
      </p>
      <div class="row">
        <button type="submit" class="primary">{pending.kind === 'create' ? t('editor.form.create') : t('editor.rename.ok')}</button>
        <button type="button" onclick={() => void endAsk()}>{t('editor.form.cancel')}</button>
      </div>
    </form>
  {/if}

  {#if editor.leaving || editor.exit}
    <div class="ask" role="group" aria-labelledby="editor-leave">
      <p id="editor-leave">{t('editor.leave.ask', { file: editor.open?.file ?? '' })}</p>
      <div class="row">
        <button type="button" class="primary" use:focusFirst onclick={() => void editor.leave('save')}>{t('editor.leave.save')}</button>
        <button type="button" onclick={() => void editor.leave('drop')}>{t('editor.leave.drop')}</button>
        <button type="button" onclick={() => void editor.leave('stay')}>{t('editor.leave.stay')}</button>
      </div>
    </div>
  {/if}

  {#if editor.conflict}
    {@const conflict = editor.conflict}
    <div class="ask conflict" role="group" aria-labelledby="editor-conflict" tabindex="-1" use:focusFirst>
      <p id="editor-conflict">{t(conflict.theirs ? 'editor.conflict.ask' : 'editor.conflict.gone', { file: conflict.file })}</p>
      <div class="row">
        {#if conflict.theirs}
          <button type="button" onclick={() => void editor.resolveConflict('reload')}>{t('editor.conflict.reload')}</button>
        {/if}
        <button type="button" class="danger" onclick={() => void editor.resolveConflict('overwrite')}>{t('editor.conflict.overwrite')}</button>
        {#if conflict.theirs}
          <button type="button" aria-expanded={comparing} aria-controls="editor-compare" onclick={() => (comparing = !comparing)}>{t('editor.conflict.compare')}</button>
        {/if}
        <button type="button" onclick={() => void editor.resolveConflict('keep')}>{t('editor.conflict.keep')}</button>
      </div>
      {#if comparing && conflict.theirs}
        <p class="muted">{t('editor.conflict.legend')}</p>
        <!-- A long comparison scrolls in its box, so the keyboard must reach it. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <pre id="editor-compare" class="diff" translate="no" tabindex="0" aria-label={t('editor.conflict.compare')}>{#each diff as line, i (i)}{#if line.kind === 'del'}<del>- {line.text}</del>{:else if line.kind === 'add'}<ins>+ {line.text}</ins>{:else}<span>  {line.text}</span>{/if}{'\n'}{/each}</pre>
      {/if}
    </div>
  {/if}

  {#if editor.failure}
    <p class="bad" role="alert">{t('editor.failed', { message: shown(editor.failure) ?? '' })}</p>
  {:else if editor.rows === null}
    <p class="muted" role="status">{t('editor.loading')}</p>
  {:else}
    <div class="panes">
      <div class="left">
        <ul class="tree" role="tree" aria-label={t('editor.tree')} bind:this={treeEl}>
          {#each shownNodes as v (v.node.key)}
            {@const node = v.node}
            <li
              role="treeitem"
              data-key={node.key}
              aria-level={v.level}
              aria-setsize={v.setsize}
              aria-posinset={v.posinset}
              aria-expanded={node.children.length > 0 || node.kind === 'group' || node.kind === 'list' ? expanded(node.key) : undefined}
              aria-selected={node.file !== undefined && node.kind !== 'member' && editor.open?.file === node.file}
              tabindex={node.key === current ? 0 : -1}
              class={['node', node.kind, { drop: dropKey === node.key, missing: memberMissing(node) }]}
              style:--level={v.level}
              draggable={node.kind === 'case' || node.kind === 'member' || node.kind === 'module' ? 'true' : undefined}
              use:contextTarget={{ kind: 'tree-node', id: node.key }}
              onclick={() => {
                focusKey = node.key;
                openNode(node);
              }}
              onfocus={() => (focusKey = node.key)}
              onkeydown={(e) => onTreeKey(e, node)}
              ondragstart={(e) => onDragStart(e, node)}
              ondragover={(e) => onDragOver(e, node)}
              ondragleave={() => dropKey === node.key && (dropKey = null)}
              ondrop={(e) => void onDrop(e, node)}
            >
              {#if node.kind === 'group' || node.kind === 'list'}<span class="twisty" aria-hidden="true">{expanded(node.key) ? '▾' : '▸'}</span>{/if}
              <span class="name" translate={node.kind === 'group' ? undefined : 'no'}>{nodeLabel(node)}</span>
              {#if node.row?.title && node.row.title !== node.label}<span class="title">{node.row.title}</span>{/if}
              {#if node.row?.refused}
                <span class="mark bad">{t('editor.mark.refused')}</span>
              {:else if node.row && node.row.problems > 0}
                <span class="mark bad">{t('editor.problems', { n: node.row.problems })}</span>
              {/if}
              {#if memberMissing(node)}<span class="mark bad">{t('editor.mark.missing')}</span>{/if}
              {#if node.kind !== 'member' && node.row?.changed === true}<span class="mark changed">{t('editor.mark.changed')}</span>{/if}
            </li>
          {/each}
        </ul>
        {#if editor.rows.length === 0}<p class="muted">{t('editor.empty')}</p>{/if}
        <p class="keys muted">{t('editor.keys')}</p>
      </div>
      <div class="right">
        {#if editor.open}
          <CaseFile {app} {editor} loaded={editor.open} {t} />
        {:else}
          <p class="muted">{t('editor.none_open')}</p>
        {/if}
      </div>
    </div>
  {/if}
  {#if import.meta.env.MODE !== 'web' && app && editor.key && editor.rows !== null}
    {@const key = editor.key}
    <!-- Only the hub can ask the engine; the web variant has no such section, and its one file
         leaves the view out (the mode is known when it is built). A chunk of its own. -->
    {#await import('./Code.svelte') then view}
      {#key key}<view.default {app} {key} {t} taken={caseIds} onnew={(from) => void ask({ kind: 'create', holds: 'case', from })} />{/key}
    {/await}
  {/if}
  <ContextMenu {registry} label={t('editor.ctx')} />
</section>

<style>
  .back {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    font: inherit;
  }
  h1 {
    font-size: 1.25rem;
    margin: 0.5rem 0;
  }
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .tools,
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0.5rem 0;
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
  button.primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  button.primary:hover {
    background: var(--accent-hover);
  }
  button.danger {
    color: var(--bad);
    border-color: var(--bad);
  }
  .ask {
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
    background: var(--surface);
    margin: 0.5rem 0;
  }
  .ask.conflict:focus-visible {
    outline: 2px solid var(--focus);
  }
  .ask p {
    margin: 0.25rem 0;
  }
  .label {
    font-weight: 600;
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }
  .fields label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  input,
  select {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.4rem;
  }
  input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .panes {
    display: grid;
    grid-template-columns: minmax(14rem, 1fr) minmax(0, 3fr);
    gap: 1rem;
    align-items: start;
  }
  @media (width < 50rem) {
    .panes {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .tree {
    list-style: none;
    margin: 0;
    padding: 0.25rem;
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
  .node.group {
    font-weight: 600;
  }
  .twisty {
    color: var(--muted);
  }
  .node.drop {
    box-shadow: inset 0 2px 0 var(--accent);
  }
  .node.missing .name {
    text-decoration: line-through;
  }
  .title {
    color: var(--muted);
    font-size: 0.9em;
  }
  .mark {
    font-size: 0.85em;
  }
  .mark.changed {
    color: var(--warn);
  }
  .keys {
    font-size: 0.85em;
  }
  .diff {
    max-block-size: 24rem;
    overflow: auto;
    margin: 0.25rem 0;
    padding: 0.4rem;
    border: 1px solid var(--line);
    border-radius: 4px;
    background: var(--bg);
    font-size: 0.85em;
  }
  .diff:focus-visible {
    outline: 2px solid var(--focus);
  }
  .diff del {
    color: var(--bad);
    text-decoration: none;
  }
  .diff ins {
    color: var(--ok);
    text-decoration: none;
  }
</style>
