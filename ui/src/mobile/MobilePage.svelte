<script lang="ts">
  // The page of testing mobil: pairing (QR code or link), the folder of a cloned export, or an export
  // loaded from GitHub; then the fleet, one
  // repository or one machine, with the views of the hub's page, one part at a time behind tabs (MUI-09), under a bar
  // that always says the way, the age and what went wrong (MUI-05, MOB-09). The settings are pages of their own. A red
  // run can be started again, confirmed twice: here, and on the phone by its lock (MUI-01, MOB-03). Notices of a red main are switched on in the settings (UnifiedPush; MOB-09 when there is none).
  import { nextStep, WAY_ABILITIES } from 'appkit-ui/mobile';
  import type { CopyInfo } from 'appkit-web/working-copy';
  import { tick, untrack } from 'svelte';
  import { formatsOf, setFormats } from '../lib/format';
  import { langOf, textsOf, type Key } from '../lib/i18n';
  import '../lib/i18n-mobile';
  import { labelOf } from '../lib/machines';
  import { UNKNOWN_MACHINE } from '../lib/machineHistory';
  import { shown, viewOf } from '../lib/model';
  import { setParts, type PanelAttributes } from '../lib/parts';
  import { askedOfExport, askedOfHub, type VersionsAsked } from '../lib/versionsAsked';
  import Confirm from '../views/Confirm.svelte';
  import Detail from '../views/Detail.svelte';
  import Machines from '../views/Machines.svelte';
  import Metrics from '../views/Metrics.svelte';
  import ToneView from '../views/Tone.svelte';
  import { readExport } from '../web/folder-source';
  import { WebReader } from '../web/web-reader.svelte';
  import type { GithubExport } from './github-export';
  import { MobileReader } from './mobile-reader.svelte';
  import { machineParts, repoParts, startParts, type Part } from './parts';
  import { PhoneSource, vaultFolder } from './phone-source';
  import './phone.css';
  import Repos from './Repos.svelte';
  import { saidKey } from './said';
  import Tabs from './Tabs.svelte';
  import UpdatePanel from './UpdatePanel.svelte';
  import { UpdateModel } from './update.svelte';
  import { ciWords, localWords } from './words';
  import { ShellError, type PhoneState, type PushStatus, type Shell } from './shell';

  let { shell, languages }: { shell: Shell; languages: readonly string[] } = $props();

  const t = $derived(textsOf(langOf(languages)));
  setFormats(() => langOf(languages));

  let phone = $state<PhoneState | null>(null);
  let reader = $state<MobileReader | WebReader | null>(null);
  let link = $state('');
  let name = $state('');
  let busy = $state(false);
  let notice = $state<string | null>(null);
  // What is wrong with the pairing link, said next to the field (the notice at the foot of the page is for the rest).
  let linkProblem = $state<string | null>(null);
  let linkField: HTMLInputElement | undefined = $state();
  let pairHeading: HTMLElement | undefined = $state();
  /** The page of the settings that is open: their list, or one of them. */
  let settings = $state<null | 'list' | 'connection' | 'notices' | 'update'>(null);
  let title: HTMLElement | undefined = $state();
  let linkOpen = $state(false);
  // An export loaded from GitHub: the page keeps it, the shell only its token. Its code comes when it is needed.
  let github = $state.raw<{ source: GithubExport; info: CopyInfo | null } | null>(null);
  let githubOpen = $state(false);
  let askRerun = $state(false);
  let askUnpair = $state(false);
  let push = $state<PushStatus | null>(null);
  // svelte-ignore state_referenced_locally (one shell for the life of the page)
  const update = new UpdateModel(shell);
  // The one notice that the app can look for a new version by itself, and the bar of a new version it found.
  let offerAuto = $state(false);
  let offered = false;
  let hideFound = $state(false);
  let settingsButton: HTMLElement | undefined = $state();

  /** The bar of the notice goes with its button: the focus moves to the settings, where all of it is. */
  async function answerOffer(on: boolean): Promise<void> {
    offerAuto = false;
    settingsButton?.focus();
    if (on) await update.setAuto(true);
  }

  async function showFound(): Promise<void> {
    await show('update');
  }

  // Which view is open. The machines without one of them chosen are a part of the start page, also when a repository
  // led there (then the way back leads to it).
  const view = $derived(
    settings !== null ? 'settings' : reader?.machinesView ? (reader.machineOpen !== null ? 'machine' : 'start') : reader?.openKey ? 'repo' : 'start',
  );
  const tabs = $derived.by((): Part[] => {
    if (!reader || view === 'settings') return [];
    if (view === 'machine') return machineParts(reader.machines, reader.machineOpen ?? '');
    return view === 'repo' ? repoParts(reader) : startParts(reader);
  });
  /** The chosen part of each view; a repository or a machine that is opened begins with its first. */
  let chosen = $state<Record<string, string | undefined>>({});
  const part = $derived.by((): string | null => {
    if (view === 'start' && reader?.machinesView) return 'machines';
    // one part needs no tab, and nothing is put away
    if (tabs.length < 2) return null;
    return (tabs.find((p) => p.id === chosen[view]) ?? tabs[0])?.id ?? null;
  });
  // What is read stays: a part that comes later (the findings are their own read) does not push itself before it.
  $effect(() => {
    if (part !== null && view !== 'start' && chosen[view] !== part) chosen[view] = part;
  });
  const openName = $derived(view === 'repo' ? reader?.openKey : view === 'machine' ? reader?.machineOpen : null);
  // Which one was open last, for each view: the way back from a machine to the repository that led there keeps its part.
  let named: { repo?: string | undefined; machine?: string | undefined } = {};
  $effect.pre(() => {
    if (view === 'start') named = reader?.openKey ? { repo: named.repo } : {};
    if ((view === 'repo' || view === 'machine') && openName && openName !== named[view]) {
      named[view] = openName;
      chosen[view] = undefined;
    }
  });

  function choose(id: string): void {
    if (view === 'start') {
      if (id === 'machines') return reader?.showMachines();
      if (reader?.machinesView) {
        reader.hideMachines();
        if (reader.openKey) reader.close();
      }
    }
    chosen[view] = id;
    window.scrollTo(0, 0);
  }

  const panel = (id: string): PanelAttributes => (part === null ? {} : { role: 'tabpanel', 'aria-labelledby': `part-${id}`, hidden: id !== part });
  setParts({ phone: true, panel, go: choose });

  const heading = $derived.by((): string => {
    if (settings !== null) return t(SETTINGS[settings]);
    if (view === 'machine') {
      const id = reader?.machineOpen ?? '';
      return id === UNKNOWN_MACHINE ? t('machines.unnamed') : (shown(labelOf(reader?.machines ?? null, id)) ?? id);
    }
    if (view === 'repo') return shown(reader?.repo?.repo.name ?? openRow?.name ?? reader?.openKey) ?? '';
    return t('mobile.title');
  });
  const SETTINGS = { list: 'mobile.settings', connection: 'mobile.connection', notices: 'mobile.push.heading', update: 'mobile.update.row' } as const;

  /** Open a page of the settings; its title has the focus, as the row that was tapped is gone. */
  async function show(page: typeof settings): Promise<void> {
    settings = page;
    await tick();
    window.scrollTo(0, 0);
    title?.focus();
  }

  /** One step back; the focus returns to what led here. */
  async function back(): Promise<void> {
    if (settings === 'list') {
      settings = null;
      await tick();
      settingsButton?.focus();
    } else if (settings !== null) {
      const from = settings;
      settings = 'list';
      await tick();
      document.querySelector<HTMLElement>(`[data-page="${from}"]`)?.focus();
    } else if (reader?.machinesView) {
      if (reader.openKey || reader.machineOpen === null) reader.hideMachines();
      // the list of the machines puts the focus back on the one that was open
      else reader.machineOpen = null;
    } else if (reader?.openKey) {
      const key = reader.openKey;
      reader.close();
      await tick();
      const row = [...document.querySelectorAll<HTMLElement>('[data-open]')].find((el) => el.dataset['open'] === key);
      (row ?? title)?.focus();
    }
  }

  // A repository or a machine that is opened: the row that was tapped is gone, its name has the focus.
  $effect(() => {
    if (!openName) return;
    window.scrollTo(0, 0);
    untrack(() => title)?.focus({ preventScroll: true });
  });

  function later(): void {
    hideFound = true;
    settingsButton?.focus();
  }

  // The window "Versions": it and its words come with the first opening.
  let versions = $state.raw<{ Window: typeof import('../views/Versions.svelte').default; asked: VersionsAsked } | null>(null);
  async function openVersions(): Promise<void> {
    notice = null;
    try {
      const engine =
        reader instanceof MobileReader ? askedOfHub(await reader.askAbout(), 'mobile') : askedOfExport(reader?.fleet?.engine ?? null, 'mobile');
      const view = await import('../views/Versions.svelte');
      const build = update.info?.build ?? null;
      versions = { Window: view.default, asked: { ...engine, version: update.info?.version || null, buildNumber: build === null ? null : String(build) } };
    } catch {
      notice = t('menu.versions_failed');
    }
  }

  /** The words of a refusal of the shell or the hub, by its word; a word without words of its own says it failed. */
  function said(prefix: 'mobile.err' | 'mobile.rerun', error: unknown): string {
    return t(saidKey(prefix, error instanceof ShellError ? error.kind : 'failed'));
  }

  /** What is loaded from GitHub, or nothing: only a phone that is not paired and reads no folder has it. */
  async function fromGithub(state: PhoneState): Promise<typeof github> {
    if (state.paired || state.vault) return null;
    const { GithubExport } = await import('./github-export');
    const source = new GithubExport(shell);
    // a storage that cannot be opened now: the phone pairs all the same
    return { source, info: await source.info().catch(() => null) };
  }

  async function open(state: PhoneState): Promise<void> {
    reader?.stop();
    reader = null;
    github = await fromGithub(state).catch(() => null);
    // For the page it is an export on the phone, like a folder: it reads, and starts nothing.
    if (github?.info) state = { ...state, vault: true, way: 'vault' };
    phone = state;
    // the settings belong to what the phone reads from
    if (!state.paired && !state.vault) settings = null;
    if (state.vault) {
      try {
        const handle = github?.info ? await github.source.folder() : vaultFolder(shell);
        const first = await readExport(handle);
        const web = new WebReader(handle, first);
        reader = web;
        await web.start();
      } catch {
        notice = t(github?.info ? 'mobile.github.unreadable' : 'mobile.next.vault');
      }
    } else if (state.paired) {
      const mobile = new MobileReader(new PhoneSource(shell));
      reader = mobile;
      await mobile.start();
      if (state.way === 'tailnet') push = await shell.pushStatus().catch(() => null);
    }
  }

  $effect(() => {
    untrack(() => {
      void shell.state().then(open, () => (notice = t('mobile.err.failed')));
      void update.open();
    });
    return () => reader?.stop();
  });

  // The hub does not take this phone any more: the shell forgot the pairing and its keys; the page pairs again.
  $effect(() => {
    const failure = reader instanceof MobileReader ? reader.linkFailure : null;
    if (failure === 'unpaired' || failure === 'other_hub') {
      untrack(() => {
        notice = t('mobile.next.pair');
        void shell.state().then(open);
      });
    }
  });

  // Back in front: read again (no polling in the background, MUI-08).
  function onVisible(): void {
    if (document.visibilityState === 'visible' && reader) {
      void reader.reload();
      if (reader.machinesView) void reader.readMachines();
    }
  }

  // Said once, on the first page with something to read: the pairing page has enough to say.
  $effect(() => {
    const info = update.info;
    if (info?.supported && !info.told && phone !== null && (phone.paired || phone.vault)) {
      untrack(() => {
        // once, also when the shell could not keep that it was shown
        if (offered) return;
        offered = true;
        offerAuto = true;
        void update.told();
      });
    }
  });

  /**
   * A code the person scanned with the camera of this app is their word already: it pairs without another tap. A link
   * that came another way (pasted, typed) waits for the button.
   */
  async function scan(): Promise<void> {
    if (busy) return;
    notice = null;
    linkProblem = null;
    busy = true;
    let text: string | null = null;
    try {
      text = await shell.scan();
    } catch (error) {
      notice = said('mobile.err', error);
    } finally {
      busy = false;
    }
    if (text === null) return;
    link = text;
    // what the shell refuses is said at the field: it is in sight by then
    linkOpen = true;
    await send();
  }

  /** Show what is wrong with the link next to its field, and put the cursor there. */
  function refuseLink(problem: string): void {
    linkProblem = problem;
    linkField?.focus();
  }

  async function pair(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    notice = null;
    linkProblem = null;
    if (link.trim() === '') return refuseLink(t('mobile.pair.link_empty'));
    await send();
  }

  /** Pair with the link in the field. */
  async function send(): Promise<void> {
    busy = true;
    try {
      const state = await shell.pair(link.trim(), name.trim() || 'Phone');
      link = '';
      notice = t('mobile.pair.done');
      await open(state);
    } catch (error) {
      refuseLink(said('mobile.err', error));
    } finally {
      busy = false;
    }
  }

  async function pickVault(): Promise<void> {
    notice = null;
    try {
      await open(await shell.vaultPick());
    } catch (error) {
      notice = said('mobile.err', error);
    }
  }

  /** What the panel of GitHub did. The part of the page it was in is another one after a load or a goodbye. */
  async function githubChanged(what: 'loaded' | 'pulled' | 'forgotten'): Promise<void> {
    notice = null;
    if (what === 'pulled') return showPulled();
    settings = null;
    githubOpen = false;
    await open(await shell.state());
    await tick();
    (what === 'loaded' ? title : pairHeading)?.focus();
  }

  /** The page on the files that are there now. */
  async function showPulled(): Promise<void> {
    if (!github) return;
    github = { ...github, info: await github.source.info() };
    // without a reader the files could not be read before: perhaps now
    if (!(reader instanceof WebReader)) return open(await shell.state());
    await reader.reload();
    if (reader instanceof WebReader && reader.stale) notice = t('mobile.github.unreadable');
  }

  /** The button of the bar: read again, for an export from GitHub with what is new there. */
  async function reload(): Promise<void> {
    if (!github?.info) return reader?.reload();
    if (busy) return;
    busy = true;
    notice = null;
    try {
      await github.source.pull();
      await showPulled();
    } catch (error) {
      const kind = (error as { kind?: unknown } | null)?.kind;
      notice =
        kind === 'unreachable' || kind === 'timeout'
          ? t('mobile.github.offline')
          : kind === 'unauthorized' || kind === 'forbidden'
            ? t('mobile.github.token')
            : t('mobile.err.failed');
    } finally {
      busy = false;
    }
  }

  async function vaultOff(): Promise<void> {
    await open(await shell.vaultOff());
  }

  async function unpair(yes: boolean): Promise<void> {
    askUnpair = false;
    if (!yes) return;
    settings = null;
    try {
      await open(await shell.forget());
      // the button that asked is gone with the pairing: the page that is there now has the focus
      await tick();
      pairHeading?.focus();
    } catch (error) {
      notice = said('mobile.err', error);
    }
  }

  /** The row of the open repository, with its CI state. */
  const openRow = $derived(reader?.fleet?.repos.find((r) => r.key === reader?.openKey) ?? null);
  const red = $derived(['failure', 'cancelled', 'no_runner'].includes(openRow?.ci_remote?.state ?? ''));
  const canRerun = $derived(phone !== null && phone.way !== null && WAY_ABILITIES[phone.way].trigger && !phone.vault);
  const offersRerun = $derived(red && canRerun && phone?.confirm === true && !reader?.machinesView);

  // A question's box goes with the part of the page that asked (a reload turned the run green, the pairing is gone),
  // without an answer: drop the question, or it opens again by itself the next time that part is there.
  $effect(() => {
    if (!offersRerun) askRerun = false;
  });
  $effect(() => {
    if (!phone?.paired) askUnpair = false;
  });

  async function rerun(yes: boolean): Promise<void> {
    askRerun = false;
    if (!yes) return;
    const key = reader?.openKey;
    if (!key || busy) return;
    busy = true;
    notice = null;
    try {
      const r = await shell.trigger('/api/testing/ci-rerun', JSON.stringify({ key }));
      if (r.status === 202) {
        notice = t('mobile.rerun.started');
      } else {
        let code = 'failed';
        try {
          const doc = JSON.parse(r.body) as { error?: { code?: unknown } };
          if (typeof doc.error?.code === 'string') code = doc.error.code;
        } catch {
          // not the hub's words
        }
        notice = said('mobile.rerun', new ShellError(code));
      }
      void reader?.reload();
    } catch (error) {
      const kind = error instanceof ShellError ? error.kind : 'failed';
      // A lost answer may have started it: look before trying again (MOB-07).
      notice =
        kind === 'cancelled'
          ? t('mobile.rerun.confirm_required')
          : kind === 'answer_lost'
            ? t('mobile.next.look')
            : kind === 'unpaired' || kind === 'other_hub'
              ? t('mobile.next.pair')
              : said('mobile.rerun', error);
      if (kind === 'unpaired' || kind === 'other_hub') void shell.state().then(open);
    } finally {
      busy = false;
    }
  }

  async function togglePush(on: boolean): Promise<void> {
    notice = null;
    try {
      push = on ? await shell.pushOn() : await shell.pushOff();
    } catch (error) {
      notice = error instanceof ShellError && error.kind === 'no_distributor' ? t('mobile.push.no_distributor') : said('mobile.err', error);
      push = await shell.pushStatus().catch(() => null);
    }
  }

  function wayText(state: PhoneState): string {
    if (github?.info?.source.kind === 'github') return t('mobile.way.github', { repo: github.info.source.repo });
    if (state.vault) return t('mobile.way.vault');
    if (state.way === 'tailnet') return t('mobile.way.tailnet', { hub: state.hub ?? '' });
    return t('mobile.way.tunnel', { hub: state.hub ?? '' });
  }

  function timeText(seconds: number): string {
    return formatsOf(langOf(languages)).momentOfSeconds(seconds);
  }

  /** What to do when the last read failed, in full below the bar. */
  const trouble = $derived(
    phone && reader instanceof MobileReader && reader.linkFailure ? t(`mobile.next.${nextStep(reader.linkFailure, phone.way ?? 'tunnel')}` as Key) : null,
  );

  const row = $derived(reader?.repo?.repo ?? openRow);
  const states = $derived(view === 'repo' && row ? viewOf(row) : null);

  const updateState = $derived(update.info?.found ? t('mobile.update.new') : (update.info?.version ?? ''));
  const noticesState = $derived.by((): string => {
    if (phone?.way !== 'tailnet') return t('mobile.push.state.tailnet');
    if (push && !push.distributor) return t('mobile.push.state.none');
    return t(push?.subscribed ? 'mobile.push.state.on' : 'mobile.push.state.off');
  });

  const status = $derived.by(() => {
    if (!phone || !reader) return '';
    if (reader instanceof MobileReader) {
      if (reader.keptAt !== null) return t('mobile.state.kept', { time: timeText(reader.keptAt) });
      if (reader.linkFailure && reader.fleet) return t('mobile.state.stays');
    }
    if (reader.phase !== 'ready' || (github?.info && busy)) return t('mobile.state.reading');
    if (github?.info?.readAt) return t('mobile.state.github', { time: timeText(Math.floor(github.info.readAt / 1000)) });
    return t('mobile.state.fresh');
  });
</script>

<svelte:document onvisibilitychange={onVisible} />

{#snippet go(page: 'connection' | 'notices' | 'update', name: string, state: string)}
  <li>
    <button type="button" class="row" data-page={page} onclick={() => void show(page)}>
      <span class="what">{name}</span>
      <span class="state">{state}</span>
      <span class="arrow" aria-hidden="true">›</span>
    </button>
  </li>
{/snippet}

{#snippet versionsRow()}
  <li>
    <button type="button" class="row" onclick={() => void openVersions()}>
      <span class="what">{t('menu.versions')}</span>
      <span class="arrow" aria-hidden="true">›</span>
    </button>
  </li>
{/snippet}

{#snippet githubPanel(from: NonNullable<typeof github>)}
  {#await import('./GithubView.svelte')}
    <p class="state" role="status">{t('mobile.loading')}</p>
  {:then view}
    <view.default source={from.source} info={from.info} lang={langOf(languages)} {t} onchange={githubChanged} />
  {:catch}
    <p class="problem" role="alert">{t('mobile.err.failed')}</p>
  {/await}
{/snippet}

<main class="phone">
  {#if phone === null}
    <p class="view state" role="status">{t('mobile.loading')}</p>
  {:else if !phone.paired && !phone.vault}
    <section class="view pair" aria-labelledby="pair-h">
      <h1 id="pair-h" tabindex="-1" bind:this={pairHeading}>{t('mobile.pair.heading')}</h1>
      <p>{t('mobile.pair.intro')}</p>
      <button type="button" class="big primary" onclick={scan}>{t('mobile.pair.scan')}</button>
      <ul class="rows">
        <li>
          <details bind:open={linkOpen}>
            <summary class="row"><span class="what">{t('mobile.pair.by_link')}</span><span class="arrow" aria-hidden="true">›</span></summary>
            <form onsubmit={pair} novalidate>
              <label data-hint={t('hint.form.mobile.link')}>
                {t('mobile.pair.link')}
                <input
                  type="url"
                  autocomplete="off"
                  spellcheck="false"
                  bind:value={link}
                  bind:this={linkField}
                  oninput={() => (linkProblem = null)}
                  aria-invalid={linkProblem !== null}
                  aria-describedby={linkProblem !== null ? 'pair-link-problem' : undefined}
                />
              </label>
              {#if linkProblem !== null}
                <p id="pair-link-problem" class="problem" role="alert">{linkProblem}</p>
              {/if}
              <label data-hint={t('hint.form.mobile.name')}>
                {t('mobile.pair.name')}
                <input type="text" maxlength="40" autocomplete="off" bind:value={name} />
              </label>
              <!-- The button is there until the pairing is on its way; then it keeps its words, says so and waits. -->
              <button type="submit" class="big primary" disabled={busy} aria-busy={busy}>{t('mobile.pair.go')}</button>
              {#if busy}
                <p class="state" role="status">{t('mobile.pair.busy')}</p>
              {/if}
            </form>
          </details>
        </li>
        <li>
          <button type="button" class="row" onclick={pickVault}>
            <span class="what">{t('mobile.pair.vault_go')}<small>{t('mobile.pair.vault')}</small></span>
            <span class="arrow" aria-hidden="true">›</span>
          </button>
        </li>
        {#if github}
          <li>
            <details bind:open={githubOpen}>
              <summary class="row"><span class="what">{t('mobile.github.go')}<small>{t('mobile.github.what')}</small></span><span class="arrow" aria-hidden="true">›</span></summary>
              {#if githubOpen}<div>{@render githubPanel(github)}</div>{/if}
            </details>
          </li>
        {/if}
        <!-- Also without a pairing: a hub that no longer takes this version refuses exactly that. -->
        <li>
          <details>
            <summary class="row"><span class="what">{t('mobile.update.row')}</span><span class="state">{updateState}</span><span class="arrow" aria-hidden="true">›</span></summary>
            <div><UpdatePanel {update} {t} lang={langOf(languages)} /></div>
          </details>
        </li>
        {@render versionsRow()}
      </ul>
    </section>
  {:else}
    <header class="bar">
      {#if settings !== null || reader?.openKey || reader?.machineOpen}
        <button type="button" class="icon" onclick={() => void back()} aria-label={t('mobile.back')}>←</button>
      {/if}
      <div class="where">
        <h1 tabindex="-1" bind:this={title} translate={view === 'repo' || view === 'machine' ? 'no' : undefined}>{heading}</h1>
        <p class="line"><span class="age" role="status">{status}</span> · {wayText(phone)}</p>
      </div>
      {#if settings === null}
        <button type="button" class="icon" onclick={() => void reload()} aria-label={t('mobile.reload')}>⟳</button>
        <button type="button" class="icon" onclick={() => void show('list')} aria-label={t('mobile.settings')} bind:this={settingsButton}>⚙</button>
      {/if}
    </header>

    {#if trouble}<p class="trouble" role="status">{trouble}</p>{/if}

    {#if settings === null && offerAuto}
      <section class="offer" aria-label={t('mobile.update.heading')}>
        <p>{t('mobile.update.offer')}</p>
        <div class="answers">
          <button type="button" class="text" onclick={() => void answerOffer(true)}>{t('mobile.update.offer_yes')}</button>
          <button type="button" class="text" onclick={() => void answerOffer(false)}>{t('mobile.update.offer_no')}</button>
        </div>
      </section>
    {:else if update.info?.found && settings === null && !hideFound}
      <section class="offer" aria-label={t('mobile.update.heading')}>
        <p>{t('mobile.update.waiting')}</p>
        <div class="answers">
          <button type="button" class="text" onclick={() => void showFound()}>{t('mobile.update.show')}</button>
          <button type="button" class="text" onclick={later}>{t('mobile.update.later')}</button>
        </div>
      </section>
    {/if}

    {#if states}
      {@const local = localWords(states, t)}
      {@const ci = ciWords(states, t)}
      <div class="head">
        <div class="states">
          <ToneView tone={local.tone} label={local.label} />
          <ToneView tone={ci.tone} label={ci.label} link={ci.link} />
        </div>
        {#if red && canRerun && phone.confirm}
          <!-- It stays under the question and while the hub answers: the focus comes back to it. -->
          <button type="button" class="text rerun" aria-busy={busy} onclick={() => (askRerun = !busy)}>{t('mobile.rerun.button')}</button>
        {/if}
      </div>
      {#if red && canRerun && !phone.confirm}<p class="trouble">{t('mobile.rerun.no_confirm')}</p>{/if}
      {#if askRerun}
        <Confirm
          heading={t('mobile.rerun.heading')}
          what={t('mobile.rerun.ask', { repo: openRow?.name ?? '' })}
          yes={t('mobile.rerun.yes')}
          no={t('mobile.rerun.no')}
          onanswer={(yes) => void rerun(yes)}
        />
      {/if}
    {/if}

    {#if part !== null}
      <div class="strip"><Tabs parts={tabs} value={part} label={t('mobile.parts')} {t} onchoose={choose} /></div>
    {/if}

    {#if askUnpair}
      <Confirm
        heading={t('mobile.unpair.heading')}
        what={t('mobile.unpair.ask')}
        yes={t('mobile.unpair.yes')}
        no={t('mobile.rerun.no')}
        danger
        onanswer={(yes) => void unpair(yes)}
      />
    {/if}

    {#if settings === 'list'}
      <ul class="rows settings">
        {@render go('connection', t('mobile.connection'), wayText(phone))}
        {#if phone.paired && !phone.vault}{@render go('notices', t('mobile.push.heading'), noticesState)}{/if}
        {@render go('update', t('mobile.update.row'), updateState)}
        {@render versionsRow()}
        {#if phone.paired && !phone.vault}
          <li class="apart">
            <button type="button" class="row danger" onclick={() => (askUnpair = true)}>
              <span class="what">{t('mobile.unpair')}</span>
              <span class="arrow" aria-hidden="true">›</span>
            </button>
          </li>
        {/if}
      </ul>
    {:else if settings === 'connection'}
      <section class="view settings">
        <dl>
          <dt>{t('mobile.connection')}</dt>
          <dd>{wayText(phone)}</dd>
          <dt>{t('mobile.connection.state')}</dt>
          <dd>{status}</dd>
          {#if phone.name}
            <dt>{t('mobile.connection.name')}</dt>
            <dd translate="no">{phone.name}</dd>
          {/if}
        </dl>
        {#if !github?.info}<p class="muted">{t('mobile.partial')}</p>{/if}
        {#if github?.info}
          {@render githubPanel(github)}
        {:else if phone.vault}
          <button type="button" class="big" onclick={vaultOff}>{t('mobile.vault.off')}</button>
        {/if}
      </section>
    {:else if settings === 'notices'}
      <section class="view settings">
        {#if phone.way !== 'tailnet'}
          <p>{t('mobile.push.only_tailnet')}</p>
        {:else if push && !push.distributor}
          <p>{t('mobile.push.no_distributor')}</p>
        {:else}
          <label class="switch" data-hint={t('hint.form.mobile.push')}>
            <input type="checkbox" checked={push?.subscribed ?? false} onchange={(e) => togglePush(e.currentTarget.checked)} />
            {t('mobile.push.label')}
          </label>
          {#if push && push.subscribed && !push.notices}<p>{t('mobile.push.no_notices')}</p>{/if}
        {/if}
      </section>
    {:else if settings === 'update'}
      <section class="view settings"><UpdatePanel {update} {t} lang={langOf(languages)} /></section>
    {/if}

    {#if reader}
      <!-- Under the settings it stays as it is, with what was typed and chosen. -->
      <div class="view" class:machine={view === 'machine'} hidden={settings !== null}>
        {#if reader.machinesView}
          <div role={view === 'start' ? 'tabpanel' : undefined} aria-labelledby={view === 'start' ? 'part-machines' : undefined}><Machines app={reader} {t} /></div>
        {:else if reader.openKey}
          <Detail app={reader} {t} />
        {:else if reader.fleet}
          <div {...panel('repos')}><Repos app={reader} {t} /></div>
          {#if reader.fleet.metrics}
            <div {...panel('costs')}><Metrics metrics={reader.fleet.metrics} {t} heading="metrics.fleet_heading" id="fleet-metrics-heading" /></div>
          {/if}
        {:else if reader.phase !== 'failed'}
          <p class="state" role="status">{t('mobile.state.reading')}</p>
        {/if}
      </div>
    {/if}
  {/if}

  {#if versions}
    <versions.Window asked={versions.asked} {t} onclose={() => (versions = null)} />
  {/if}

  {#if notice}
    <p class="notice" role="status">{notice}</p>
  {/if}
</main>

<style>
  /* The page runs under the status bar, the notch and the gesture bar (viewport-fit=cover, an edge-to-edge window of the
     shell): what is read or tapped keeps inside the safe area. The rows go up to both edges and keep the room themselves. */
  .phone {
    --bar: 4rem;
    max-inline-size: 48rem;
    margin-inline: auto;
    padding-block-start: env(safe-area-inset-top, 0px);
    padding-block-end: calc(2rem + env(safe-area-inset-bottom, 0px));
    -webkit-tap-highlight-color: transparent;
  }
  /* The bar sticks to the top edge of the screen and carries the notch's room itself, so that nothing scrolls under it. */
  .bar {
    position: sticky;
    inset-block-start: 0;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-block-size: calc(var(--bar) + env(safe-area-inset-top, 0px));
    margin-block-start: calc(-1 * env(safe-area-inset-top, 0px));
    padding-block: 0.5rem;
    padding-block-start: calc(0.5rem + env(safe-area-inset-top, 0px));
    padding-inline: max(0.25rem, env(safe-area-inset-left, 0px)) max(0.25rem, env(safe-area-inset-right, 0px));
    background: var(--bg);
    border-block-end: 1px solid var(--line);
    z-index: 2;
  }
  .strip {
    position: sticky;
    inset-block-start: calc(var(--bar) + env(safe-area-inset-top, 0px));
    background: var(--bg);
    z-index: 1;
  }
  .where {
    flex: 1;
    min-inline-size: 0;
    padding-inline: 0.25rem;
  }
  .where:first-child {
    padding-inline-start: 0.75rem;
  }
  .where h1,
  .where .line {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .where h1 {
    font-size: 1.15rem;
    line-height: 1.4;
  }
  .where .line {
    color: var(--muted);
    font-size: 0.85em;
    line-height: 1.4;
  }
  .icon,
  .text,
  .big {
    min-block-size: 48px;
    min-inline-size: 48px;
    border-radius: 6px;
  }
  .icon {
    flex: none;
    border: 0;
    background: none;
    font-size: 1.25rem;
  }
  .text {
    padding-inline: 0.75rem;
  }
  .big {
    display: block;
    inline-size: 100%;
    margin-block: 0.75rem;
  }
  .primary {
    background: var(--accent);
    color: var(--accent-text);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.5rem var(--side);
    border-block-end: 1px solid var(--line);
  }
  .states {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }
  .rerun {
    flex: none;
    font-weight: 600;
  }
  .pair h1 {
    font-size: 1.25rem;
    padding-block-start: 1rem;
  }
  .pair .rows {
    margin-block-start: 1.5rem;
  }
  .pair label,
  .switch {
    display: block;
    margin-block: 0.75rem;
  }
  .pair input {
    display: block;
    inline-size: 100%;
    margin-block-start: 0.25rem;
  }
  .switch input {
    min-inline-size: 24px;
    min-block-size: 24px;
    margin-inline-end: 0.5rem;
  }
  .settings dt {
    color: var(--muted);
    font-size: 0.85em;
    margin-block-start: 1rem;
  }
  .settings dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .rows.settings {
    margin-inline: 0;
  }
  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .offer,
  .trouble {
    margin: 0;
    padding: 0.75rem var(--side);
    border-block-end: 1px solid var(--line);
  }
  .state {
    color: var(--muted);
  }
  .problem {
    color: var(--bad);
    margin-block: 0.25rem 0;
  }
  .notice {
    position: sticky;
    inset-block-end: calc(0.5rem + env(safe-area-inset-bottom, 0px));
    margin-inline: var(--side);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.75rem;
  }
</style>
