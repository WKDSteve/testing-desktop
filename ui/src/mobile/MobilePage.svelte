<script lang="ts">
  // The page of testing mobil: pairing (QR code or link) or the folder of a cloned export; then the fleet and one
  // repository, with the views of the hub's page, under a bar that always says the way, the age and what went wrong
  // (MUI-05, MOB-09). A red run can be started again, confirmed twice: here, and on the phone by its lock (MUI-01,
  // MOB-03). Notices of a red main are switched on in the settings (UnifiedPush; MOB-09 when there is none).
  import { nextStep, WAY_ABILITIES } from 'appkit-ui/mobile';
  import { tick, untrack } from 'svelte';
  import { formatsOf, setFormats } from '../lib/format';
  import { langOf, textsOf, type Key } from '../lib/i18n';
  import '../lib/i18n-mobile';
  import { askedOfExport, askedOfHub, type VersionsAsked } from '../lib/versionsAsked';
  import Confirm from '../views/Confirm.svelte';
  import Detail from '../views/Detail.svelte';
  import Machines from '../views/Machines.svelte';
  import Overview from '../views/Overview.svelte';
  import { readExport } from '../web/folder-source';
  import { WebReader } from '../web/web-reader.svelte';
  import { MobileReader } from './mobile-reader.svelte';
  import { PhoneSource, vaultFolder } from './phone-source';
  import { saidKey } from './said';
  import UpdatePanel from './UpdatePanel.svelte';
  import { UpdateModel } from './update.svelte';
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
  let settings = $state(false);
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
  let aboutHeading: HTMLElement | undefined = $state();

  /** The bar of the notice goes with its button: the focus moves to the settings, where all of it is. */
  async function answerOffer(on: boolean): Promise<void> {
    offerAuto = false;
    settingsButton?.focus();
    if (on) await update.setAuto(true);
  }

  async function showFound(): Promise<void> {
    settings = true;
    await tick();
    aboutHeading?.focus();
  }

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

  async function open(state: PhoneState): Promise<void> {
    reader?.stop();
    reader = null;
    phone = state;
    if (state.vault) {
      try {
        const handle = vaultFolder(shell);
        const first = await readExport(handle);
        const web = new WebReader(handle, first);
        reader = web;
        await web.start();
      } catch {
        notice = t('mobile.next.vault');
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

  async function vaultOff(): Promise<void> {
    await open(await shell.vaultOff());
  }

  async function unpair(yes: boolean): Promise<void> {
    askUnpair = false;
    if (!yes) return;
    settings = false;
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
    if (state.vault) return t('mobile.way.vault');
    if (state.way === 'tailnet') return t('mobile.way.tailnet', { hub: state.hub ?? '' });
    return t('mobile.way.tunnel', { hub: state.hub ?? '' });
  }

  function timeText(seconds: number): string {
    return formatsOf(langOf(languages)).momentOfSeconds(seconds);
  }

  const status = $derived.by(() => {
    if (!phone || !reader) return '';
    if (reader instanceof MobileReader) {
      if (reader.linkFailure) return t(`mobile.next.${nextStep(reader.linkFailure, phone.way ?? 'tunnel')}` as Key);
      if (reader.keptAt !== null) return t('mobile.state.kept', { time: timeText(reader.keptAt) });
    }
    return reader.phase === 'ready' ? t('mobile.state.fresh') : t('mobile.state.reading');
  });
</script>

<svelte:document onvisibilitychange={onVisible} />

<main class="phone">
  {#if phone === null}
    <p class="state" role="status">{t('mobile.loading')}</p>
  {:else if !phone.paired && !phone.vault}
    <section class="pair" aria-labelledby="pair-h">
      <h1 id="pair-h" tabindex="-1" bind:this={pairHeading}>{t('mobile.pair.heading')}</h1>
      <p>{t('mobile.pair.intro')}</p>
      <button type="button" class="big" onclick={scan}>{t('mobile.pair.scan')}</button>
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
      <h2>{t('mobile.pair.vault')}</h2>
      <button type="button" class="big" onclick={pickVault}>{t('mobile.pair.vault_go')}</button>
      <!-- Also without a pairing: a hub that no longer takes this version refuses exactly that. -->
      <UpdatePanel {update} {t} lang={langOf(languages)} />
      <button type="button" class="big" onclick={() => void openVersions()}>{t('menu.versions')}</button>
    </section>
  {:else}
    <header class="bar">
      {#if reader?.machinesView}
        <button type="button" class="icon" onclick={() => (reader?.machineOpen ? (reader.machineOpen = null) : reader?.hideMachines())} aria-label={t('mobile.back')}>←</button>
      {:else if reader?.openKey}
        <button type="button" class="icon" onclick={() => reader?.close()} aria-label={t('mobile.back')}>←</button>
      {/if}
      <div class="where">
        <span class="way">{wayText(phone)}</span>
        <span class="age" role="status">{status}</span>
      </div>
      {#if reader?.hasMachines && !reader.machinesView && !reader.openKey}
        <button type="button" class="text" onclick={() => reader?.showMachines()}>{t('menu.machines')}</button>
      {/if}
      <button type="button" class="icon" onclick={() => reader?.reload()} aria-label={t('mobile.reload')}>⟳</button>
      <button type="button" class="icon" onclick={() => (settings = !settings)} aria-label={t('mobile.settings')} aria-expanded={settings} bind:this={settingsButton}>⚙</button>
    </header>

    {#if settings}
      <section class="settings" aria-label={t('mobile.settings')}>
        {#if phone.paired && !phone.vault}
          <h2>{t('mobile.push.heading')}</h2>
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
          <button type="button" class="big danger" onclick={() => (askUnpair = true)}>{t('mobile.unpair')}</button>
        {/if}
        {#if phone.vault}
          <button type="button" class="big" onclick={vaultOff}>{t('mobile.vault.off')}</button>
        {/if}
        <UpdatePanel {update} {t} lang={langOf(languages)} bind:heading={aboutHeading} />
        <button type="button" class="big" onclick={() => void openVersions()}>{t('menu.versions')}</button>
      </section>
    {/if}

    {#if offerAuto}
      <section class="offer" aria-label={t('mobile.update.heading')}>
        <p>{t('mobile.update.offer')}</p>
        <div class="answers">
          <button type="button" class="text" onclick={() => void answerOffer(true)}>{t('mobile.update.offer_yes')}</button>
          <button type="button" class="text" onclick={() => void answerOffer(false)}>{t('mobile.update.offer_no')}</button>
        </div>
      </section>
    {:else if update.info?.found && !settings && !hideFound}
      <section class="offer" aria-label={t('mobile.update.heading')}>
        <p>{t('mobile.update.waiting')}</p>
        <div class="answers">
          <button type="button" class="text" onclick={() => void showFound()}>{t('mobile.update.show')}</button>
          <button type="button" class="text" onclick={later}>{t('mobile.update.later')}</button>
        </div>
      </section>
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

    {#if reader}
      {#if reader.machinesView}
        <Machines app={reader} {t} />
      {:else}
      <p class="partial">{t('mobile.partial')}</p>
      {#if reader.openKey}
        {#if red && canRerun}
          <div class="rerun">
            {#if !phone.confirm}
              <p>{t('mobile.rerun.no_confirm')}</p>
            {:else}
              <!-- It stays under the question and while the hub answers: the focus comes back to it. -->
              <button type="button" class="big" aria-busy={busy} onclick={() => (askRerun = !busy)}>{t('mobile.rerun.button')}</button>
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
          </div>
        {/if}
        <Detail app={reader} {t} />
      {:else if reader.fleet}
        <Overview app={reader} {t} />
      {:else if reader.phase === 'failed'}
        <p class="state" role="status">{status}</p>
      {:else}
        <p class="state" role="status">{t('mobile.state.reading')}</p>
      {/if}
      {/if}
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
     shell): what is read or tapped keeps inside the safe area. */
  .phone {
    max-inline-size: 48rem;
    margin-inline: auto;
    padding-block-start: env(safe-area-inset-top, 0px);
    padding-block-end: calc(2rem + env(safe-area-inset-bottom, 0px));
    padding-inline: max(0.75rem, env(safe-area-inset-left, 0px)) max(0.75rem, env(safe-area-inset-right, 0px));
    -webkit-tap-highlight-color: transparent;
  }
  /* The bar sticks to the top edge of the screen and carries the notch's room itself, so that nothing scrolls under it. */
  .bar {
    position: sticky;
    inset-block-start: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-block-start: calc(-1 * env(safe-area-inset-top, 0px));
    padding-block: 0.5rem;
    padding-block-start: calc(0.5rem + env(safe-area-inset-top, 0px));
    background: var(--bg);
    border-block-end: 1px solid var(--line);
    z-index: 1;
  }
  .where {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }
  .way {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .age {
    color: var(--muted);
    font-size: 0.9em;
  }
  .icon,
  .text,
  .big {
    min-block-size: 48px;
    min-inline-size: 48px;
  }
  .text {
    padding-inline: 0.75rem;
  }
  .big {
    display: block;
    inline-size: 100%;
    margin-block: 0.5rem;
  }
  .primary {
    background: var(--accent);
    color: var(--accent-text);
  }
  .danger {
    color: var(--bad);
  }
  .pair label,
  .switch {
    display: block;
    margin-block: 0.75rem;
  }
  .pair input[type='url'],
  .pair input[type='text'] {
    display: block;
    inline-size: 100%;
    min-block-size: 48px;
    margin-block-start: 0.25rem;
  }
  .switch input {
    min-inline-size: 24px;
    min-block-size: 24px;
    margin-inline-end: 0.5rem;
  }
  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .settings,
  .offer,
  .rerun {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.75rem;
    margin-block: 0.75rem;
  }
  .partial,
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
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.75rem;
  }
</style>
