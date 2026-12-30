<script lang="ts">
  // The page of the web variant: the way in until a folder is open, then the same views as on the hub, with how old the
  // export is. It looks at the folder when the window gets the focus back and every 30 seconds (the kit's watch). A
  // folder that is the recording of a stepped run is played back instead (Replay.svelte). The test cases of a folder open
  // in the hub's editor (views/Editor.svelte), over the folder and the core the file carries (cases-source.ts, core.ts).
  import type { StatusField } from 'appkit-ui/shell';
  import { watchFolder, type Watcher } from 'appkit-web/watch';
  import { untrack } from 'svelte';
  // The mark of the page, from assets/icons of this repository (rule APP-11); a data: URL in the single file.
  import logo from '../../../assets/icons/testing-web/testing-web-small.svg?url';
  import { formatsOf, setFormats } from '../lib/format';
  import { langOf, textsOf, type Key } from '../lib/i18n';
  import '../lib/i18n-web';
  import { ageOf, shown } from '../lib/model';
  import { askedOfExport } from '../lib/versionsAsked';
  import { messageOf } from '../lib/reader.svelte';
  import { Editor as CasesEditor } from '../lib/editor.svelte';
  import Detail from '../views/Detail.svelte';
  import EditorView from '../views/Editor.svelte';
  import { inputFolderSupport, pickFolderByInput } from 'appkit-web/folder-input';
  import { caseFolderOf, downloadFolder, FolderCasesSource, type CaseFolder } from './cases-source';
  import { embeddedCore } from './core';
  import Frame from '../views/Frame.svelte';
  import Overview from '../views/Overview.svelte';
  import type { Entry, EntryState } from './entry';
  import { signatureOf } from './folder-source';
  import type { Recording } from './recording';
  import Replay from './Replay.svelte';
  import { WebReader } from './web-reader.svelte';
  import WebEntry from './WebEntry.svelte';

  let { entry, languages, build }: { entry: Entry; languages: readonly string[]; build: string | null } = $props();

  const t = $derived(textsOf(langOf(languages)));
  setFormats(() => langOf(languages));

  let reader = $state<WebReader | null>(null);
  let folderName = $state('');
  let replay = $state<Recording | null>(null);
  let now = $state(Date.now());
  let watcher: Watcher | null = null;

  // The editor of the test cases of a folder, and what the way to it says meanwhile.
  // `readOnly`: the folder came through an input (no File System Access): a save is a download
  let cases = $state<{ editor: CasesEditor; name: string; readOnly: boolean } | null>(null);
  let casesNote = $state<string | null>(null);
  type DirectoryWindow = { showDirectoryPicker(options: { id: string; mode: 'readwrite' }): Promise<FileSystemDirectoryHandle> };
  const canWrite = typeof window !== 'undefined' && 'showDirectoryPicker' in window;
  const canInput = !canWrite && typeof document !== 'undefined' && inputFolderSupport(document);

  /** Open the editor over `folder` with the core the file carries. */
  async function startCases(name: string, folder: () => Promise<CaseFolder>, readOnly: boolean): Promise<void> {
    casesNote = t('web.cases.opening', { name });
    try {
      const core = await embeddedCore();
      if (core === null) {
        casesNote = t('web.cases.no_core');
        return;
      }
      const editor = new CasesEditor(new FolderCasesSource(await folder(), core, readOnly), 'web');
      await editor.load();
      leave();
      reader = null;
      replay = null;
      casesNote = null;
      cases = { editor, name, readOnly };
    } catch (error) {
      casesNote = t('web.cases.failed', { message: messageOf(error) });
    }
  }

  /** A save of a folder read through an input: the text as a file to download. */
  function download(name: string, text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function openCasesByInput(): Promise<void> {
    const pick = await pickFolderByInput(document);
    if (pick.kind === 'cancelled') return;
    if (pick.kind !== 'picked') {
      casesNote = t('web.cases.failed', { message: pick.kind === 'failed' ? pick.message : t(`web.cases.input.${pick.kind}` as Key) });
      return;
    }
    await startCases(pick.folder.name, () => downloadFolder(pick.folder, download), true);
  }

  async function openCases(): Promise<void> {
    let root: FileSystemDirectoryHandle;
    try {
      root = await (window as unknown as DirectoryWindow).showDirectoryPicker({ id: 'testing-web-cases', mode: 'readwrite' });
    } catch (error) {
      // cancelled: the way in stays as it was
      if (error instanceof DOMException && error.name === 'AbortError') return;
      casesNote = t('web.cases.failed', { message: messageOf(error) });
      return;
    }
    await startCases(root.name, () => caseFolderOf(root), false);
  }

  function closeCases(): void {
    cases = null;
    void entry.start();
  }

  /** The way in is left when a folder is open: the reader takes over, and the folder is watched when it can be. */
  async function enter(state: Extract<EntryState, { step: 'open' }>): Promise<void> {
    leave();
    const next = new WebReader(state.handle, state.snapshot);
    folderName = state.name;
    reader = next;
    await next.start();
    // Another folder was chosen meanwhile: this one is not to be watched.
    if (reader !== next) return;
    // A folder chosen through an input is a list of files made once: there is nothing to look at again.
    if (state.readOnce) return;
    // No signature yet: one taken now could already hold an export newer than what was read, which would then never
    // show. The first look reads again, and finds the same export or the newer one.
    watcher = watchFolder('', {
      signature: () => signatureOf(state.handle),
      onChange: () => next.reload(),
      onError: () => {
        // The folder is gone or the permission was taken back: the page stays on what it read.
      },
      // A hidden tab does not look at the folder every 30 seconds (the kit's watcher does not know that); it looks
      // once when it is in front again (below).
      setTimer: (fn, ms) => setInterval(() => void (document.hidden || fn()), ms),
      clearTimer: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
      onFocus: (listener) => {
        const whenShown = (): void => void (document.hidden || listener());
        window.addEventListener('focus', listener);
        document.addEventListener('visibilitychange', whenShown);
        return () => {
          window.removeEventListener('focus', listener);
          document.removeEventListener('visibilitychange', whenShown);
        };
      },
    });
  }

  function leave(): void {
    watcher?.stop();
    watcher = null;
    reader?.stop();
  }

  function otherFolder(): void {
    leave();
    reader = null;
    replay = null;
    void entry.start();
  }

  $effect(() => {
    untrack(() => {
      void entry.start();
    });
    const off = entry.subscribe((state) => {
      if (state.step === 'open') void enter(state);
      if (state.step === 'replay') {
        leave();
        reader = null;
        folderName = state.name;
        replay = state.recording;
      }
    });
    // The age of the export on the page goes on while nothing changes, once a minute and when the page comes back to
    // the front; a page in the background keeps no clock.
    const refreshAge = (): void => void (document.hidden || (now = Date.now()));
    const clock = setInterval(refreshAge, 60_000);
    document.addEventListener('visibilitychange', refreshAge);
    return () => {
      off();
      clearInterval(clock);
      document.removeEventListener('visibilitychange', refreshAge);
      leave();
    };
  });

  // The tab names the folder that is open (its name, never a path): two of them side by side are told apart.
  const openFolder = $derived(shown(cases ? cases.name : reader || replay ? folderName : ''));
  $effect(() => {
    document.title = openFolder ? `${t('app.title')} - ${openFolder}` : t('app.title');
  });

  function ageWord(iso: string | null): string {
    const age = iso ? ageOf(iso, now) : null;
    return age ? t(`web.ago.${age.unit}` as Key, { n: age.n }) : '';
  }

  function timeWord(iso: string | null): string {
    return iso ? formatsOf(langOf(languages)).moment(iso) : '';
  }

  const status = $derived.by((): StatusField[] => {
    if (!reader) return [];
    const time = timeWord(reader.generatedAt);
    const ago = ageWord(reader.generatedAt);
    return [
      { id: 'folder', label: t('status.folder'), text: shown(folderName) ?? '', ...(build ? { popover: page } : {}) },
      { id: 'export', label: t('status.export'), text: ago ? t('web.exported', { time, ago }) : t('web.exported_at', { time }) },
    ];
  });
</script>

{#snippet page()}
  <p>{t('web.folder', { name: shown(folderName) ?? '' })}</p>
  <p>{t('web.build', { build: build ?? '' })}</p>
{/snippet}

{#if reader}
  <Frame
    app={reader}
    {t}
    {logo}
    {status}
    actions={[{ kind: 'action', label: t('web.other_folder'), onselect: otherFolder }]}
    versions={async () => askedOfExport(reader?.fleet?.engine ?? null, 'web')}
  >
    {#if reader.stale}
      <p class="stale" role="alert">
        {t('web.stale')}
        {t(`web.notice.${reader.stale.code}` as Key, { detail: shown(reader.stale.detail) ?? '' })}
      </p>
    {/if}
    {#if reader.openKey}
      <Detail app={reader} {t} />
    {:else if reader.phase === 'ready'}
      <Overview app={reader} {t} />
    {/if}
  </Frame>
{:else if cases}
  <header class="plain"><span class="brand" translate="no"><img src={logo} alt="" width="20" height="20" />{t('app.title')}</span></header>
  <main class="cases">
    {#if cases.readOnly}<p class="cases-note" role="note">{t('web.cases.read_only')}</p>{/if}
    <EditorView app={null} editor={cases.editor} {t} name={cases.name} leave={{ label: t('web.cases.back'), go: closeCases }} />
  </main>
{:else if replay}
  <header class="plain"><span class="brand" translate="no"><img src={logo} alt="" width="20" height="20" />{t('app.title')}</span></header>
  <main class="replay"><Replay recording={replay} name={folderName} {t} onOther={otherFolder} /></main>
{:else}
  <header class="plain"><span class="brand" translate="no"><img src={logo} alt="" width="20" height="20" />{t('app.title')}</span></header>
  <main>
    <WebEntry {entry} {t} oncases={canWrite ? () => void openCases() : canInput ? () => void openCasesByInput() : null} casesReadOnly={canInput} />
    {#if casesNote}<p class="cases-note" role="status">{casesNote}</p>{/if}
  </main>
{/if}

<style>
  .stale {
    color: var(--bad);
    overflow-wrap: anywhere;
  }
  .plain {
    padding: 0.6rem 1rem;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .replay,
  .cases {
    padding: 1rem;
    max-width: 80rem;
  }
  .cases-note {
    max-width: 38rem;
    margin: 0 auto;
    overflow-wrap: anywhere;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 700;
  }
</style>
