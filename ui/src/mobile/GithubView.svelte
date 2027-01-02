<script lang="ts">
  // Load the export from a repository on GitHub, and what belongs to it afterwards (get the new state, a new token,
  // disconnect): the storage panel of the kit with the choice of a repository, for an app that only reads. It and the
  // words of the kit come with the first opening.
  import { kitTexts, lookup, repoPanelLabels, type RepoToken } from 'appkit-ui';
  import RepoPanel from 'appkit-ui/RepoPanel.svelte';
  import { tokenTemplateUrl } from 'appkit-web/github';
  import type { CopyInfo } from 'appkit-web/working-copy';
  import { onMount } from 'svelte';
  import type { textsOf } from '../lib/i18n';
  import { NoExport, type GithubExport } from './github-export';

  let {
    source,
    info,
    lang,
    t,
    onchange,
  }: {
    source: GithubExport;
    /** What is loaded; `null`: nothing yet. */
    info: CopyInfo | null;
    lang: 'en' | 'de';
    t: ReturnType<typeof textsOf>;
    /** The copy is another one now: loaded, fetched again or gone. */
    onchange: (what: 'loaded' | 'pulled' | 'forgotten') => Promise<void>;
  } = $props();

  const labels = $derived(repoPanelLabels((key) => lookup(kitTexts[lang], key)));
  let token = $state<RepoToken | null>(null);

  onMount(() => {
    void source.viewer().then(
      (viewer) => (token ??= viewer),
      // Offline: a token is there, only its name is not known. The setup goes on to the list, which says what is wrong.
      () => {
        if (info === null) token ??= { login: '', expiresAt: null };
      },
    );
  });

  async function load(repo: string, branch: string): Promise<void> {
    try {
      await source.load(repo, branch);
    } catch (error) {
      throw error instanceof NoExport ? new Error(t('mobile.github.no_export', { repo })) : error;
    }
    await onchange('loaded');
  }
</script>

<RepoPanel
  {labels}
  {info}
  {token}
  canSend={false}
  templateUrl={tokenTemplateUrl({ name: 'testing mobil', write: false })}
  actions={{
    saveToken: async (value) => (token = await source.saveToken(value)),
    github: (signal) => source.client(signal),
    load,
    pull: async () => {
      const result = await source.pull();
      await onchange('pulled');
      return result;
    },
    commit: () => Promise.reject(new Error('read only')),
    resolve: () => Promise.resolve(),
    forget: async () => {
      await source.forget();
      token = null;
      await onchange('forgotten');
    },
  }}
/>
