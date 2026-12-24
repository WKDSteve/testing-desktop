// The words of a refusal of the shell or the hub on the phone page, by its one word (`Failure` of `mobile/src/lib.rs`).

import type { Key } from '../lib/i18n';
import { MOBILE_DICTIONARIES } from '../lib/i18n-mobile';

/**
 * The refusals that say which side needs an update (`LinkError::AppTooOld`, `HubTooOld` of appkit-mobile): their own
 * words wherever the page meets them, so that the person learns whether to update the app or the hub on the PC.
 */
export const UPDATE_KINDS: readonly string[] = ['app_too_old', 'hub_too_old'];

/** The key of the words of a refusal; a word without words of its own says that it failed. */
export function saidKey(prefix: 'mobile.err' | 'mobile.rerun', kind: string): Key {
  if (UPDATE_KINDS.includes(kind)) return `mobile.err.${kind}` as Key;
  const key = `${prefix}.${kind}`;
  return (key in MOBILE_DICTIONARIES.en ? key : `${prefix}.failed`) as Key;
}
