// The two states of a repository in a few words, for a row and for the head of its page.
import type { Key } from '../lib/i18n';
import type { Tone, View } from '../lib/model';

type Say = (key: Key, params?: Record<string, string | number>) => string;

/** The last local run: "local 2 failed". */
export function localWords(view: View, t: Say): { tone: Tone; label: string } {
  if (!view.local) return { tone: 'unknown', label: t('local.none') };
  const { tone, failed } = view.local;
  return { tone, label: t('mobile.local', { state: failed > 0 ? t('local.failed', { n: failed }) : t(`tone.${tone}` as Key) }) };
}

/** The CI as a whole, over all systems: "CI red". */
export function ciWords(view: View, t: Say): { tone: Tone; label: string; link: string | null } {
  if (!view.run) return { tone: 'unknown', label: t('mobile.ci', { state: t('ci.not_asked') }), link: null };
  return { tone: view.run.tone, label: t('mobile.ci', { state: t(`tone.${view.run.tone}` as Key) }), link: view.run.link };
}
