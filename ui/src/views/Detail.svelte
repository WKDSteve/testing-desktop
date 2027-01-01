<script lang="ts">
  // One repository: its rows of the overview again, the link to its CI run, and its red cases with their output.
  import type { Reader } from '../lib/reader.svelte';
  import { endedBy, guardFor, guardTip, guardWord, refusedFor, restartedFor, waitsFor, whyKey } from '../lib/guard';
  import { isRuleId } from '../lib/handover';
  import { handTask } from '../lib/handTask';
  import type { Key } from '../lib/i18n';
  import { taskIntent } from '../lib/intent';
  import { caseCopy, messageGroups } from '../lib/insight';
  import { caseTitle, ciTip, redCases, shown, SYSTEMS, viewOf, type Tone } from '../lib/model';
  import { getParts } from '../lib/parts';
  import { mayNeedRelease, releaseCommand } from '../lib/release';
  import { fileTextProblem, type RunView } from '../lib/run';
  import CopyIcon from './CopyIcon.svelte';
  import CopyText from './CopyText.svelte';
  import HistoryView from './History.svelte';
  import MetricsView from './Metrics.svelte';
  import Tip from './Tip.svelte';
  import ToneView from './Tone.svelte';

  let { app, t }: { app: Reader; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const parts = getParts();
  const doc = $derived(app.repo);
  const view = $derived(doc ? viewOf(doc.repo) : null);
  const cases = $derived(doc ? redCases(doc.cases) : []);
  const messages = $derived(messageGroups(cases));
  const name = $derived(view?.name ?? app.fleet?.repos.find((r) => r.key === app.openKey)?.name ?? '');

  // "Make a task" at a finding: the intent goes to the clipboard, and the person pastes it in tasks-desktop, which
  // shows its own form (lib/intent.ts). Which finding was asked last, and whether the browser took the text.
  // `said` is the sentence beside the button, `show` the intent itself when the clipboard refused it.
  let handed = $state<{ at: number; text: string; said: Key; id?: string; bad: boolean; show: boolean } | null>(null);
  // Another repository, or its findings read again: the sentence belonged to a finding that is no longer that row,
  // and the hub is asked again which tasks name the findings (a task saved in tasks-desktop since then shows here).
  $effect(() => {
    void app.findings;
    handed = null;
    void hub?.readHandover();
  });
  // Back from tasks-desktop: the task that was saved there stands at its finding.
  $effect(() => {
    if (!hub) return;
    const again = (): void => void hub.readHandover();
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  });

  async function makeTask(at: number, text: string): Promise<void> {
    handed = { at, text, ...(await handTask(hub, text)) };
  }

  /** Open the task that names a finding already, in tasks-desktop. */
  async function openTask(at: number, id: string): Promise<void> {
    if (!hub) return;
    const opened = await hub.openTasks(id);
    const said: Key = opened === 'task' ? 'findings.task.open.done' : opened === 'page' ? 'findings.task.open.page' : opened === 'not_installed' ? 'findings.task.open.missing' : 'findings.task.open.failed';
    handed = { at, text: '', said, id, bad: opened === 'not_installed' || opened === 'failed', show: false };
  }

  // The rule a finding names, shown by rules-desktop: what the last press of "Open rule" came to, at its finding.
  let ruled = $state<{ at: number; said: Key; id: string; bad: boolean } | null>(null);

  async function openRule(at: number, id: string): Promise<void> {
    if (!hub) return;
    const opened = await hub.openRule(id);
    const said: Key = opened === 'rule' ? 'findings.rule.open.done' : opened === 'page' ? 'findings.rule.open.page' : opened === 'not_installed' ? 'findings.rule.open.missing' : 'findings.rule.open.failed';
    ruled = { at, said, id, bad: opened === 'not_installed' || opened === 'failed' };
  }

  function toneWord(tone: Tone): string {
    return t(`tone.${tone}` as Key);
  }

  // A run through the engine: only the page on the hub (`App`) starts one; a folder and a phone have none.
  const hub = $derived(app.hasStep ? app.onHub() : null);
  // A red CI run can be a job the runner guard refused: the command that releases its commit, for a terminal. Only
  // the page on the hub can also walk through the release itself; a folder (the web variant) only names the command.
  const remote = $derived(doc?.repo.ci_remote ?? null);
  const release = $derived(remote && mayNeedRelease(remote.state) ? releaseCommand(remote.repo, remote.sha) : null);
  // How the runner guard treats it: shown, never changed here. In solo mode there is nothing to release.
  const guard = $derived(guardFor(app.guards, remote?.repo));
  // The engine says outright that the guard refused this run: the commit waits, and the assistant opens at it.
  const waits = $derived(view ? waitsFor(app.guards, view, app.released) : null);
  const restarted = $derived(view ? restartedFor(view, app.released) : null);
  const noRelease = $derived(view ? refusedFor(app.guards, view) : null);
  let fileText = $state('');
  let fileField: HTMLInputElement | undefined = $state();
  // The button stays usable until the run is on its way; a form that cannot be sent says why next to the field and
  // puts the cursor there. An empty field is a problem only after the person tried to send it.
  let fileTried = $state(false);
  let starting = $state(false);
  const fileProblem = $derived.by(() => {
    const problem = fileTextProblem(fileText);
    return problem === 'empty' && !fileTried ? null : problem;
  });

  async function onRunFile(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!hub || starting || hub.run?.running === true) return;
    if (fileTextProblem(fileText) !== null) {
      fileTried = true;
      fileField?.focus();
      return;
    }
    starting = true;
    try {
      await hub.runStart(fileText);
    } finally {
      starting = false;
    }
  }

  function runWhat(run: RunView): string {
    if (run.what === 'file') return t('run.what.file', { file: shown(run.file) ?? '' });
    if (run.what === 'task') return t('run.what.task', { task: shown(run.task) ?? '' });
    if (run.what === 'list') return t('run.what.list', { list: shown(run.list) ?? '' });
    return t(`run.what.${run.what}` as Key);
  }
</script>

<!-- On which machines it ran, and on a phone the CI of each system, which the overview of the PC has in its columns. -->
{#snippet where()}
  {#if parts.phone && view?.run}
    <h3>{t('col.ci')}</h3>
    <ul class="systems">
      {#each SYSTEMS as system (system)}
        {@const tip = ciTip(view, system)}
        <li>
          <span translate="no">{system}</span>
          <Tip text={t(tip.key, tip.params)}><ToneView tone={view.ci[system].tone} label={toneWord(view.ci[system].tone)} link={view.ci[system].link} /></Tip>
        </li>
      {/each}
    </ul>
  {/if}
  {#if doc && app.hasMachines}
    <!-- a chunk of its own; without it the page of the repository says what it always said -->
    {#await import('./RanOn.svelte') then view}
      {#key doc.repo.name}<view.default {app} repo={doc.repo.name} {t} />{/key}
    {/await}
  {/if}
{/snippet}

<section aria-labelledby={parts.phone ? undefined : 'detail-heading'}>
  {#if !parts.phone}
    <button type="button" class="back" onclick={() => app.close()}>← {t('detail.back')}</button>
    <h1 id="detail-heading" translate="no">{shown(name)}</h1>
  {/if}

  {#if app.repoFailure}
    <p class="bad" role="status">{t('detail.failed', { message: shown(app.repoFailure) ?? '' })}</p>
  {:else if !doc || !view}
    <p class="muted" role="status">{t('detail.loading', { name: shown(name) ?? '' })}</p>
  {:else}
    {#if !parts.phone}
    <p class="summary">
      {#if view.local}
        <ToneView tone={view.local.tone} label={view.local.failed > 0 ? t('local.failed', { n: view.local.failed }) : toneWord(view.local.tone)} />
      {:else}
        <span class="muted">{t('local.none')}</span>
      {/if}
      {#if view.run}
        <ToneView tone={view.run.tone} label={`${t('ci.run')}: ${toneWord(view.run.tone)}`} link={view.run.link} />
      {/if}
    </p>
    {/if}

    <div {...parts.panel('cases')}>
    {#if doc.notes.length > 0}
      <h2>{t('detail.notes')}</h2>
      <ul class="notes">
        {#each doc.notes as note, i (i)}
          <li>{shown(note)}</li>
        {/each}
      </ul>
    {/if}

    <h2 class="part-name">{t('detail.red_cases')}</h2>
    {#if cases.length === 0}
      <p class="muted">{t('detail.no_red')}</p>
    {:else}
      {#if messages.length > 0}
        <h3>{t('detail.same_messages')}</h3>
        <ul class="groups">
          {#each messages as group, i (i)}
            <li>
              <details>
                <summary><strong>{group.n} ×</strong> <span class="mono" translate="no">{shown(group.title)}</span></summary>
                <ul>
                  {#each group.places as place, j (j)}
                    <li class="mono" translate="no">{shown(place)}</li>
                  {/each}
                </ul>
              </details>
              <CopyIcon text={group.copy} label={t('copy.group', { n: group.n, what: shown(group.title) ?? '' })} {t} />
            </li>
          {/each}
        </ul>
      {/if}
      <ol class="cases">
        <!-- By position: two cases of one name in one file have the same id, and a key twice stops the page. -->
        {#each cases as c, i (i)}
          <li>
            <div class="case-head">
              <ToneView tone="red" label={c.status} />
              <strong translate="no">{caseTitle(c)}</strong>
              {#if c.flaky}<span class="tag">{t('detail.flaky')}</span>{/if}
              <span class="muted mono" translate="no">{shown(c.file)}{#if c.line !== null}, {t('detail.line', { n: c.line })}{/if}</span>
              <CopyIcon text={caseCopy(c)} label={t('copy.case', { what: caseTitle(c) })} {t} />
            </div>
            {#if c.message}
              <p class="label">{t('detail.message')}</p>
              <!-- What the engine wrote can be taller than its box (20rem): every such box scrolls, so the keyboard must reach it. -->
              <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
              <pre translate="no" tabindex="0" aria-label={t('detail.message')}>{shown(c.message)}</pre>
            {/if}
            {#if c.expected !== null || c.actual !== null}
              <div class="pair">
                <div>
                  <p class="label">{t('detail.expected')}</p>
                  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                  <pre translate="no" tabindex="0" aria-label={t('detail.expected')}>{shown(c.expected) ?? ''}</pre>
                </div>
                <div>
                  <p class="label">{t('detail.actual')}</p>
                  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                  <pre translate="no" tabindex="0" aria-label={t('detail.actual')}>{shown(c.actual) ?? ''}</pre>
                </div>
              </div>
            {/if}
            {#if c.fails.length > 0}
              <ul class="fails">
                {#each c.fails as f, i (i)}
                  <li class="mono" translate="no">{#if f.line !== null}{t('detail.line', { n: f.line })}: {/if}{shown(f.msg) ?? ''}</li>
                {/each}
              </ul>
            {/if}
          </li>
        {/each}
      </ol>
      {#if doc.cases_omitted > 0}
        <p class="muted">{t('detail.omitted', { n: doc.cases_omitted })}</p>
      {/if}
    {/if}
    </div>

    {#if doc.history && (!parts.phone || doc.history.runs.length > 0)}
      <HistoryView history={doc.history} repo={doc.repo.name} cases={doc.cases} {t} more={parts.phone ? where : undefined} />
    {:else if parts.phone}
      <div {...parts.panel('runs')}>{@render where()}</div>
    {/if}

    {#if doc.metrics}
      <div {...parts.panel('costs')}><MetricsView metrics={doc.metrics} {t} /></div>
    {/if}

    {#if !parts.phone}{@render where()}{/if}

    <div {...parts.panel('guard')}>
    {#if guard}
      <h2>{t('col.guard')}</h2>
      <p><strong>{t(guardWord(guard))}</strong>. {t(guardTip(guard))}</p>
      {#if guard.flipped}<p class="warn">{t('guard.flipped', { why: endedBy(guard.flipped, t) })} {t('guard.who')}</p>{/if}
      <p class="muted">{t('guard.how')}</p>
    {/if}

    {#if release && guard?.mode === 'solo'}
      <h2>{t('release.detail.heading')}</h2>
      <p class="muted">{t('release.detail.solo')}</p>
    {:else if release && restarted}
      <h2>{t('release.detail.heading')}</h2>
      <p class="muted" data-restarted>{t('waits.restarted_tip')}</p>
    {:else if release && noRelease}
      <h2>{t('why.heading')}</h2>
      <p class="warn" data-refused>{t(whyKey(noRelease))}</p>
    {:else if release}
      <h2>{t('release.detail.heading')}</h2>
      <p class={waits ? 'warn' : 'muted'} data-waits={waits ? '' : undefined}>{t(waits ? 'waits.detail' : 'release.detail.note')}</p>
      {#if waits && view?.why}<p class="muted" data-why={view.why}>{t(whyKey(view.why))}</p>{/if}
      <CopyText text={release} label={t('release.command.label')} {t} />
      {#if hub}
        <p class="run"><button type="button" onclick={() => hub.showRelease(remote?.repo ?? undefined, waits ?? undefined)}>{t(waits ? 'waits.open' : 'release.detail.open')}</button></p>
      {/if}
    {/if}
    </div>

    {#if hub}
      {@const run = hub.run}
      {@const busy = run?.running === true}
      <h2>{t('run.heading')}</h2>
      <p class="muted">{t('run.note')}</p>
      <div class="run">
        <button type="button" disabled={busy} onclick={() => void hub.runStart()}>{t('run.suite')}</button>
        <form class="run-file" onsubmit={onRunFile}>
          <label data-hint={t('hint.form.run.file')}>
            {t('run.file.label')}
            <input
              type="text"
              bind:value={fileText}
              bind:this={fileField}
              oninput={() => (fileTried = false)}
              maxlength="100"
              spellcheck="false"
              autocomplete="off"
              aria-invalid={fileProblem !== null}
              aria-describedby={fileProblem ? 'run-file-problem' : undefined}
            />
          </label>
          <button type="submit" disabled={busy || starting} aria-busy={starting}>{t('run.file.button')}</button>
        </form>
      </div>
      {#if fileProblem}
        <p class="bad" id="run-file-problem">{t(`run.file.${fileProblem}` as Key)}</p>
      {/if}
      {#if starting}
        <p class="muted" role="status">{t('run.starting')}</p>
      {/if}
      {#if hub.runFailure}
        <p class="bad" role="status">{t('run.failed', { message: shown(hub.runFailure) ?? '' })}</p>
      {/if}
      {#if run}
        {#if run.running}
          <p role="status">{t(run.key === null || run.key === app.openKey ? 'run.running' : 'run.other', { what: runWhat(run) })}</p>
          <p class="run"><button type="button" onclick={() => void hub.runAbort()}>{t('run.abort')}</button></p>
        {:else if run.key === app.openKey && run.verdict}
          <p role="status">
            <ToneView
              tone={run.verdict === 'green' ? 'green' : run.verdict === 'not_written' ? 'waiting' : 'red'}
              label={t('run.ended', { what: runWhat(run), verdict: t(`run.verdict.${run.verdict}` as Key) })}
            />
          </p>
          {#if run.block}
            <p class={run.block.written ? 'muted' : 'bad'} role="status">
              {t(run.block.written ? 'run.block.written' : 'run.block.not_written', { outcome: shown(run.block.outcome) ?? '' })}
            </p>
          {/if}
          {#if run.output}
            <p class="label">{t('run.output')}</p>
            <!-- The end of what the engine wrote can be taller than its box: it scrolls, so the keyboard must reach it. -->
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <pre translate="no" tabindex="0" aria-label={t('run.output')}>{shown(run.output)}</pre>
          {/if}
        {/if}
      {/if}
    {/if}

    {#if hub}
      <h2>{t('editor.heading')}</h2>
      <p class="muted">{t('editor.intro')}</p>
      <button type="button" class="edit-cases" onclick={() => void hub.showEditor()}>{t('editor.open')}</button>
    {/if}

    {#if app.hasStep}
      <h2>{t('step.sheets')}</h2>
      {#if app.sheetsFailure}
        <p class="bad" role="status">{t('step.sheets.failed', { message: shown(app.sheetsFailure) ?? '' })}</p>
      {:else if app.sheets === null}
        <p class="muted" role="status">{t('step.sheets.loading')}</p>
      {:else if app.sheets.length === 0}
        <p class="muted">{t('step.sheets.none')}</p>
      {:else}
        <ul class="sheets">
          {#each app.sheets as name (name)}
            <li>
              <span class="mono" translate="no">{shown(name)}</span>
              <button type="button" onclick={() => void app.stepSheet(name)}>{t('step.run', { name: shown(name) ?? '' })}</button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}

    {#if app.hasFindings}
    <div {...parts.panel('findings')}>
    <h2 class="part-name">{t('findings.heading')}</h2>
    {#if app.findingsFailure}
      <p class="bad" role="status">{t('findings.failed', { message: shown(app.findingsFailure) ?? '' })}</p>
    {:else if app.findings === null}
      <p class="muted" role="status">{t('findings.loading')}</p>
    {:else if app.findings.length === 0}
      <p class="muted">{t('findings.none')}</p>
    {:else}
      <ul class="findings">
        <!-- By position: the fingerprint is the engine's, and a key twice stops the page. -->
        {#each app.findings as f, i (i)}
          {@const intent = taskIntent(f)}
          {@const tasks = hub?.handover?.links?.get(f.fp) ?? []}
          <li>
            <div class="case-head">
              <span class="tag">{shown(f.kind) ?? ''}</span>
              <strong>{shown(f.title) ?? ''}</strong>
              {#if f.where}
                <span class="muted mono" translate="no">{shown(f.where.file)}{#if f.where.line !== null}, {t('detail.line', { n: f.where.line })}{/if}</span>
              {/if}
            </div>
            {#if f.excerpt}
              <!-- What the engine wrote can be taller than its box (20rem): every such box scrolls, so the keyboard must reach it. -->
              <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
              <pre translate="no" tabindex="0" aria-label={t('findings.excerpt')}>{shown(f.excerpt)}</pre>
            {/if}
            {#if f.repro}
              <p class="label">{t('findings.repro')}</p>
              <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
              <pre translate="no" tabindex="0" aria-label={t('findings.repro')}>{shown(f.repro)}</pre>
            {/if}
            {#if f.rule && hub?.handover?.rulesApp && isRuleId(f.rule)}
              <!-- An id in the form of a rule id, on a hub that knows the way to rules-desktop: the rule is one press away. -->
              {@const rule = f.rule}
              <p class="hand">
                <span class="label">{t('findings.rule')}:</span>
                <button type="button" onclick={() => void openRule(i, rule)}>{t('findings.rule.open', { id: rule })}</button>
                <span class="outcome" class:bad={ruled?.at === i && ruled.bad} role="status">
                  {ruled?.at === i ? t(ruled.said, { id: ruled.id }) : ''}
                </span>
              </p>
            {:else if f.rule}
              <p class="label">{t('findings.rule')}: <span class="mono" translate="no">{shown(f.rule)}</span></p>
            {/if}
            {#if f.run}
              <p class="label">
                {#if f.run.link}
                  <a href={f.run.link} target="_blank" rel="noopener noreferrer">{t('findings.run')}: {shown(f.run.source)}{#if f.run.os} ({shown(f.run.os)}){/if}</a>
                {:else}
                  {t('findings.run')}: {shown(f.run.source)}{#if f.run.os} ({shown(f.run.os)}){/if}
                {/if}
              </p>
            {/if}
            {#if tasks.length > 0 && hub}
              <!-- A task names this finding already: it is shown, and no second one is offered. -->
              <p class="hand">
                <span class="label">{t('findings.task.has')}:</span>
                {#each tasks as task (task.id)}
                  <button type="button" onclick={() => void openTask(i, task.id)}>{t('findings.task.open', { id: task.id })}</button>
                  {#if task.status}<span class="muted" translate="no">({task.status})</span>{/if}
                {/each}
                <span class="outcome" class:bad={handed?.at === i && handed.bad} role="status">
                  {handed?.at === i ? t(handed.said, { id: handed.id ?? '' }) : ''}
                </span>
              </p>
            {:else if intent}
              <p class="hand">
                <button type="button" aria-describedby="hand-hint-{i}" onclick={() => void makeTask(i, intent)}>{t('findings.task')}</button>
                <!-- Said before the press: the button takes the place of what the person copied last. -->
                <span class="muted" id="hand-hint-{i}">{t('findings.task.hint')}</span>
                <!-- Beside the button, never in it: what happened, and what to do next in the other app. -->
                <span class="outcome" class:bad={handed?.at === i && handed.bad} role="status">
                  {handed?.at === i ? t(handed.said) : ''}
                </span>
              </p>
              {#if handed?.at === i && handed.show}
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <pre translate="no" tabindex="0" aria-label={t('findings.task.text')}>{handed.text}</pre>
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    </div>
    {/if}

    {#if import.meta.env.MODE !== 'web' && hub && app.openKey}
      {@const key = app.openKey}
      <!-- Last, since it is read last: nothing below it moves when it comes. A chunk of its own; only the page on the PC
           has it, and only where something was counted. The one file of the web variant leaves the view out. -->
      {#await import('./Usage.svelte') then view}
        {#key key}<view.default app={hub} {key} repo={doc.repo} {t} />{/key}
      {/await}
    {/if}
  {/if}
</section>

<style>
  .groups {
    list-style: none;
    margin: 0 0 0.75rem;
    padding: 0;
  }
  .groups > li {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.25rem 0;
    border-bottom: 1px solid var(--line);
  }
  .groups details {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .groups summary {
    min-height: 2.75rem;
    padding-block: 0.6rem;
    cursor: pointer;
  }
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
  h2 {
    font-size: 1rem;
    margin: 1rem 0 0.5rem;
  }
  .summary {
    display: flex;
    gap: 1.5rem;
    flex-wrap: wrap;
  }
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .warn {
    color: var(--warn);
  }
  .mono,
  pre {
    font-family: var(--mono);
  }
  /* Foreign text (a path, a test title, a sheet name) has no place to break: it breaks anywhere instead of widening the page. */
  .mono,
  h1,
  .case-head strong {
    overflow-wrap: anywhere;
    min-width: 0;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--surface-2);
    border-radius: var(--radius);
    padding: 0.5rem;
    margin: 0.25rem 0;
    max-height: 20rem;
    overflow: auto;
  }
  .cases > li,
  .hand {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 0.75rem;
    align-items: baseline;
    margin: 0.5rem 0 0;
  }
  .hand .outcome {
    min-width: 0;
    flex: 1 1 100%;
  }
  .findings > li {
    margin-bottom: 1rem;
    border-bottom: 1px solid var(--line);
    padding-bottom: 0.75rem;
  }
  .case-head {
    min-width: 0;
    display: flex;
    gap: 0.75rem;
    flex-wrap: wrap;
    align-items: baseline;
  }
  .tag {
    border: 1px solid var(--border);
    border-radius: var(--radius-pill);
    padding: 0 0.4rem;
    font-size: 0.85em;
  }
  .label {
    margin: 0.4rem 0 0;
    color: var(--muted);
    font-size: 0.85em;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.75rem;
  }
  .systems {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .systems > li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
  }
  .sheets {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .run {
    display: flex;
    gap: 1rem;
    flex-wrap: wrap;
    align-items: end;
  }
  .run-file {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    align-items: end;
  }
  .run-file label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: 0.9em;
  }
  .run input {
    font: inherit;
    font-family: var(--mono);
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.4rem;
  }
  .run button:disabled {
    color: var(--muted);
    cursor: default;
  }
  .run button,
  .sheets button,
  .hand button,
  .edit-cases {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.2rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .edit-cases:hover,
  .hand button:hover,
  .sheets button:hover:not(:disabled) {
    border-color: var(--accent);
  }
  .sheets button:disabled {
    color: var(--muted);
    cursor: default;
  }
  .sheets > li {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    padding: 0.25rem 0;
  }
</style>
