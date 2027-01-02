// The page of testing mobil, inside the Tauri shell (mobile/). Every request to a hub goes over the bridge to the shell
// (appkit-ui/mobile `ipcFetch`), which holds the way, the keys and the session. The one address the page reaches itself
// is api.github.com, to load an export (mobile/github-export.ts); the policy of the shell's WebView allows no other.
//
// The tokens and base rules of appkit-ui first, the palette of this app between them, as on the hub.

import 'appkit-ui/tokens.css';
import './palette.css';
import 'appkit-ui/base.css';
import './page.css';
import { installTooltips } from 'appkit-ui/tooltip';
import { mount } from 'svelte';
import { langOf, textsOf } from './lib/i18n';
import MobilePage from './mobile/MobilePage.svelte';
import { Shell, tauriInvoke } from './mobile/shell';

const target = document.getElementById('app');
if (target === null) throw new Error('#app is missing');

const invoke = tauriInvoke();
if (invoke === null) {
  target.textContent = 'testing mobil runs inside its app only.';
} else {
  installTooltips(document, window, { regionLabel: () => textsOf(langOf(navigator.languages))('hint.region') });
  mount(MobilePage, { target, props: { shell: new Shell(invoke), languages: navigator.languages } });
}
