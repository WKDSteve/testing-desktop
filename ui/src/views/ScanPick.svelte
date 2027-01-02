<script lang="ts">
  import { tick } from 'svelte';
  // Targets of the open module from a scan: the accessibility tree of a page or a window (`testing-scan/1`), scanned by
  // the engine through the hub (an app of `.testing.lua`, an address, for the engine desktop also a window that is open
  // already, in which the person can point at an element) or read from a file the engine wrote. A person
  // filters the tree, picks elements and names them; the picked ones join the draft's targets, which the core checks
  // and Save writes, as a target typed by hand.
  import type { Editor } from '../lib/editor.svelte';
  import type { Key } from '../lib/i18n';
  import { shown as visible } from '../lib/model';
  import { messageOf } from '../lib/reader.svelte';
  import { frameSteps, pickable, pickProblems, scanFrom, shownElements, suggestName, windowsFrom, withPicked, type RunningWindow, type Scan, type ScanElement } from '../lib/scan';
  import { targetsOf } from '../lib/steps';

  let { editor, t }: { editor: Editor; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const id = $props.id();
  let scan = $state<Scan | null>(null);
  let problem = $state<string | null>(null);
  let filter = $state('');
  // the picked elements by index, each with the name of its target
  let picks = $state<Record<number, string>>({});
  let tried = $state(false);
  let said = $state('');
  let app = $state('');
  let open = $state('');
  let scanning = $state(false);
  // the windows of the running programs, once asked for, and the id of the chosen one
  let windows = $state<RunningWindow[] | null>(null);
  let chosen = $state('');
  let list = $state<HTMLUListElement>();
  // the web page has no engine: there a scan is only a file
  const canScan = $derived(typeof editor.source.caseScan === 'function');
  const canWindows = $derived(typeof editor.source.caseWindows === 'function' && typeof editor.source.caseScanWindow === 'function');

  const engine = $derived(typeof editor.draft?.['engine'] === 'string' ? editor.draft['engine'] : '');
  // The scan reads with the engine of the module, so its targets find the elements in a run of that engine; desktop and
  // webview read the window of an app (the hub refuses an address for them).
  const scanEngine = $derived(['browser', 'desktop', 'webview'].includes(engine) ? engine : null);
  const ofWindow = $derived(scanEngine === 'desktop' || scanEngine === 'webview');
  const existing = $derived(new Set(targetsOf(editor.draft).map(([n]) => n)));
  const shownList = $derived(scan ? shownElements(scan.elements, filter) : []);
  const pickMap = $derived(new Map(Object.entries(picks).map(([i, n]) => [Number(i), n])));
  const problems = $derived(pickProblems(pickMap, existing));
  const otherEngine = $derived(scan !== null && scan.engine !== engine);

  function take(text: string): void {
    const got = scanFrom(text);
    scan = 'scan' in got ? got.scan : null;
    problem = 'problem' in got ? got.problem : null;
    picks = {};
    tried = false;
  }

  async function read(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    said = '';
    take(await file.text());
  }

  /** One question to the engine at a time; `saying` stands while it runs. */
  async function ask(saying: string, run: () => Promise<void>): Promise<void> {
    if (scanning) return;
    scanning = true;
    problem = null;
    said = saying;
    try {
      await run();
    } catch (error) {
      problem = messageOf(error);
      said = '';
    } finally {
      scanning = false;
    }
  }

  function takeAnswer(answer: unknown): void {
    const doc = typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>)['scan'] : null;
    take(JSON.stringify(doc ?? null));
    said = scan ? t('editor.scan.scanned', { n: scan.elements.length }) : '';
  }

  function scanNow(event: SubmitEvent): void {
    event.preventDefault();
    void ask(t('editor.scan.scanning'), async () => {
      scan = null;
      takeAnswer(await editor.source.caseScan?.(editor.key, app.trim() || null, ofWindow ? null : open.trim() || null, scanEngine));
    });
  }

  function listWindows(): void {
    void ask(t('editor.scan.listing'), async () => {
      const got = windowsFrom(await editor.source.caseWindows?.(editor.key));
      windows = got;
      if (!got.some((w) => w.id === chosen && !w.minimized)) chosen = '';
      said = t('editor.scan.listed', { n: got.length });
    });
  }

  function scanWindow(pick: boolean): void {
    if (chosen === '') return;
    void ask(t(pick ? 'editor.scan.pointing' : 'editor.scan.reading'), async () => {
      scan = null;
      takeAnswer(await editor.source.caseScanWindow?.(editor.key, chosen, pick));
      if (pick && scan) await showPicked(scan);
    });
  }

  /** The element the person pointed at: chosen when a target finds it alone, and in view. */
  async function showPicked(of: Scan): Promise<void> {
    const e = of.picked === null ? undefined : of.elements[of.picked];
    if (!e) {
      said = t(of.pickEnd === 'timeout' ? 'editor.scan.point_timeout' : 'editor.scan.point_left', { n: of.elements.length });
      return;
    }
    filter = '';
    if (pickable(e)) toggle(e, true);
    said = t(pickable(e) ? 'editor.scan.pointed' : 'editor.scan.pointed_not', { element: visible(elementText(e)) ?? '' });
    await tick();
    list?.querySelector('[data-pointed]')?.scrollIntoView({ block: 'nearest' });
  }

  function toggle(e: ScanElement, on: boolean): void {
    if (!on) {
      const { [e.index]: _gone, ...rest } = picks;
      picks = rest;
      return;
    }
    picks = { ...picks, [e.index]: suggestName(e, new Set([...existing, ...Object.values(picks)])) };
  }

  function add(event: SubmitEvent): void {
    event.preventDefault();
    tried = true;
    if (!scan || !editor.draft || otherEngine || pickMap.size === 0 || problems.size > 0) return;
    const n = pickMap.size;
    editor.edit({ ...editor.draft, targets: Object.fromEntries(withPicked(targetsOf(editor.draft), scan.elements, pickMap)) });
    picks = {};
    tried = false;
    said = t('editor.scan.added', { n });
  }

  const targetText = (target: ScanElement['target']): string => (typeof target === 'string' ? target : JSON.stringify(target));
  const label = (e: ScanElement): string => e.name || e.text || '';
  const elementText = (e: ScanElement): string => (label(e) === '' ? e.role : `${e.role} “${label(e)}”`);
</script>

<details class="scan">
  <summary>{t('editor.scan.open')}</summary>
  <p class="muted">{t('editor.scan.about')}</p>
  {#if canScan}
    <form class="engine" onsubmit={scanNow} aria-labelledby="{id}-engine">
      <fieldset>
        <legend id="{id}-engine">{t('editor.scan.by_engine')}</legend>
        {#if ofWindow}<p class="muted" id="{id}-window">{t('editor.scan.window', { engine })}</p>{/if}
        <label data-hint={t('hint.form.editor.scan_app')}>
          {ofWindow ? t('editor.scan.app_window') : t('editor.scan.app')}
          <input bind:value={app} required={ofWindow} aria-describedby={ofWindow ? `${id}-window` : undefined} autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" />
        </label>
        {#if !ofWindow}
          <label data-hint={t('hint.form.editor.scan_address')}>
            {t('editor.scan.address')}
            <input bind:value={open} autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" inputmode="url" />
          </label>
        {/if}
        <button type="submit" disabled={scanning || (app.trim() === '' && (ofWindow || open.trim() === ''))}>{t('editor.scan.run')}</button>
      </fieldset>
    </form>
    {#if scanEngine === 'desktop' && canWindows}
      <fieldset>
        <legend>{t('editor.scan.open_window')}</legend>
        <p class="muted">{t('editor.scan.open_window_about')}</p>
        <button type="button" disabled={scanning} data-hint={t('hint.form.editor.scan_list')} onclick={listWindows}>{t('editor.scan.list')}</button>
        {#if windows?.length === 0}<p class="muted">{t('editor.scan.no_windows')}</p>{/if}
        {#if windows && windows.length > 0}
          <ul>
            {#each windows as w, i (w.id)}
              <li>
                <span class="pick" data-hint={t('hint.form.editor.scan_choose')}>
                  <input
                    type="radio"
                    name="{id}-window"
                    id="{id}-v{i}"
                    value={w.id}
                    bind:group={chosen}
                    disabled={w.minimized}
                    aria-describedby={w.minimized ? `${id}-p${i} ${id}-m${i}` : `${id}-p${i}`}
                  />
                  <label for="{id}-v{i}" translate="no">{visible(w.title)}</label>
                </span>
                <span class="muted" id="{id}-p{i}" translate="no">{visible(w.program)}</span>
                {#if w.minimized}<span class="muted" id="{id}-m{i}">{t('editor.scan.minimized')}</span>{/if}
              </li>
            {/each}
          </ul>
          <div class="acts">
            <button type="button" disabled={scanning || chosen === ''} data-hint={t('hint.form.editor.scan_window')} onclick={() => scanWindow(false)}>{t('editor.scan.read_window')}</button>
            <button type="button" disabled={scanning || chosen === ''} data-hint={t('hint.form.editor.scan_point')} onclick={() => scanWindow(true)}>{t('editor.scan.point')}</button>
          </div>
        {/if}
      </fieldset>
    {/if}
  {/if}
  <label data-hint={t('hint.form.editor.scan_file')}>
    {t('editor.scan.file')}
    <input type="file" accept=".json,application/json" onchange={read} />
  </label>
  {#if problem}<p class="bad" role="alert">{visible(problem)}</p>{/if}
  {#if scan}
    <p class="muted" translate="no">{t('editor.scan.of', { engine: scan.engine, source: visible(scan.source) ?? '', n: scan.elements.length })}</p>
    {#if otherEngine}<p class="bad" role="alert">{t('editor.scan.other_engine', { scan: scan.engine, module: engine })}</p>{/if}
    {#if scan.problems.length > 0}
      <ul class="engine-problems" aria-label={t('editor.scan.problems')}>
        {#each scan.problems as p, i (i)}<li translate="no">{visible(p)}</li>{/each}
      </ul>
    {/if}
    <search>
      <label data-hint={t('hint.form.editor.scan_filter')}>
        {t('editor.scan.filter')}
        <input type="search" bind:value={filter} autocomplete="off" spellcheck="false" />
      </label>
    </search>
    <form onsubmit={add} aria-labelledby="{id}-legend">
      <fieldset>
        <legend id="{id}-legend">{t('editor.scan.elements', { n: shownList.length, of: scan.elements.length })}</legend>
        {#if shownList.length === 0}<p class="muted">{t('editor.scan.none')}</p>{/if}
        <ul bind:this={list}>
          {#each shownList as e (e.index)}
            {@const picked = e.index in picks}
            {@const bad = problems.get(e.index)}
            <li style:--depth={e.depth} data-pointed={scan.picked === e.index ? '' : undefined}>
              <span class="pick" data-hint={t('hint.form.editor.scan_pick')}>
                <input
                  type="checkbox"
                  id="{id}-e{e.index}"
                  checked={picked}
                  disabled={!pickable(e)}
                  aria-describedby={[e.fragile && `${id}-f${e.index}`, e.frames.length > 0 && `${id}-i${e.index}`, !pickable(e) && `${id}-w${e.index}`].filter(Boolean).join(' ') || undefined}
                  onchange={(ev) => toggle(e, ev.currentTarget.checked)}
                />
                <label for="{id}-e{e.index}"><span class="role" translate="no">{e.role}</span> <span translate="no">{visible(label(e))}</span></label>
              </span>
              {#if scan.picked === e.index}<span class="pointed">{t('editor.scan.pointed_here')}</span>{/if}
              {#if e.target !== null}<code translate="no">{visible(targetText(e.target))}</code>{/if}
              {#if e.fragile}
                <span class="note fragile" id="{id}-f{e.index}"><strong>{t('editor.scan.fragile')}</strong> {t('editor.scan.fragile_why')}</span>
              {/if}
              {#if e.frames.length > 0}
                {@const way = frameSteps(e.frames)}
                <span class="note" id="{id}-i{e.index}">{t('editor.scan.in_frame', { before: visible(way.before) ?? '', after: way.after })}</span>
              {/if}
              {#if !pickable(e)}
                <span class="muted" id="{id}-w{e.index}">{e.target === null ? t('editor.scan.no_target') : t('editor.scan.matches', { n: e.matches })}</span>
              {/if}
              {#if picked}
                <label class="name" data-hint={t('hint.form.editor.target_name')}>
                  {t('editor.scan.name_of', { element: visible(elementText(e)) ?? '' })}
                  <input
                    value={picks[e.index]}
                    spellcheck="false"
                    autocomplete="off"
                    aria-invalid={tried && bad !== undefined}
                    aria-describedby={tried && bad ? `${id}-n${e.index}` : undefined}
                    oninput={(ev) => (picks = { ...picks, [e.index]: ev.currentTarget.value })}
                  />
                </label>
                {#if tried && bad}<span class="bad" id="{id}-n{e.index}">{t(`editor.scan.${bad}` as Key)}</span>{/if}
              {/if}
            </li>
          {/each}
        </ul>
      </fieldset>
      <button type="submit" disabled={pickMap.size === 0 || otherEngine}>{t('editor.scan.add', { n: pickMap.size })}</button>
    </form>
  {/if}
  <p role="status" class="said">{said}</p>
</details>

<style>
  .scan {
    margin: 0.75rem 0;
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.35rem 0.6rem;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    margin: 0.4rem 0;
  }
  input:not([type='checkbox'], [type='radio']) {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.15rem 0.35rem;
  }
  [aria-invalid='true'] {
    border-color: var(--bad);
    outline: 1px solid var(--bad);
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0.4rem 0;
  }
  legend {
    font-weight: 600;
    padding: 0;
  }
  ul {
    list-style: none;
    margin: 0.25rem 0;
    padding: 0;
    max-block-size: 24rem;
    overflow: auto;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.6rem;
    padding-block: 0.15rem;
    padding-inline-start: calc(var(--depth, 0) * 1.1rem);
    border-bottom: 1px solid var(--line);
  }
  [data-pointed] {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .pointed {
    font-weight: 600;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .pick {
    display: inline-flex;
    align-items: baseline;
    gap: 0.35rem;
  }
  .pick label {
    display: inline;
    margin: 0;
  }
  .role {
    font-family: ui-monospace, monospace;
    color: var(--muted);
  }
  code {
    font-size: 0.85em;
    overflow-wrap: anywhere;
  }
  .name {
    flex-basis: 100%;
    margin: 0 0 0 1.5rem;
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.15rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    border-color: var(--accent);
  }
  button:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .muted {
    color: var(--muted);
  }
  .note {
    flex-basis: 100%;
    margin-inline-start: 1.5rem;
    font-size: 0.9em;
    overflow-wrap: anywhere;
  }
  .fragile strong {
    color: var(--bad);
  }
  .bad {
    color: var(--bad);
  }
  .engine fieldset {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 0.75rem;
    align-items: end;
  }
  .engine legend {
    flex-basis: 100%;
  }
  .engine label {
    flex: 1 1 14rem;
  }
  .engine-problems {
    color: var(--bad);
    margin: 0.25rem 0;
    padding-inline-start: 1.2rem;
  }
  .said:empty {
    display: none;
  }
</style>
