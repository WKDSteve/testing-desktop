<script lang="ts">
  // The run a link asks for (`testing-desktop open --run`, from hub-desktop): a modal question that names the
  // repository and the file. Only the button "Start the run" starts it; closing the question in any other way (the
  // other button, Esc) drops it. The safe answer has the focus: a link comes from outside the page.
  import type { App } from '../lib/app.svelte';
  import type { Key } from '../lib/i18n';
  import { shown } from '../lib/model';
  import Confirm from './Confirm.svelte';

  let { app, name, t }: { app: App; name: string; t: (key: Key, params?: Record<string, string | number>) => string } = $props();

  const file = $derived(app.runOffer?.file ?? null);
</script>

<Confirm
  heading={t('offer.heading')}
  what={file === null ? t('offer.suite', { repo: shown(name) ?? '' }) : t('offer.file', { repo: shown(name) ?? '', file: shown(file) ?? '' })}
  note={t('offer.note')}
  yes={t('offer.yes')}
  no={t('offer.no')}
  onanswer={(yes) => (yes ? void app.confirmRunOffer() : app.dismissRunOffer())}
/>
