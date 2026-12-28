// What the window "Versions" shows (the panel is the kit's, the same in every app): the build of this page (`__BUILD__`,
// buildInfo.ts) put together with what answers for the engine: the hub (`about`), or the export that a page without a
// hub reads, which names the engine that wrote it.

import { versionsLabels, type Versions, type VersionsLabels } from 'appkit-ui/versions';
import type { BuildInfo } from './buildInfo';
import type { Key } from './i18n';
import type { VersionsAsked } from './versionsAsked';

const APP_REPO = 'https://github.com/WKDSteve/testing-desktop';
const KIT_REPO = 'https://github.com/WKDSteve/appkit';

type T = (key: Key, params?: Record<string, string | number>) => string;

/** The operating system the browser names, where it does (Chromium); null elsewhere, never a guess from the agent string. */
export function systemOf(nav: object): string | null {
  const platform = (nav as { userAgentData?: { platform?: unknown } }).userAgentData?.platform;
  return typeof platform === 'string' && platform !== '' ? platform : null;
}

export function versionsOf(asked: VersionsAsked, build: BuildInfo, system: string | null, t: T): Versions {
  const { engine, problem } = asked;
  const silent = problem === null ? null : problem === 'no_hub' ? t('versions.no_hub') : t('versions.problem', { word: problem });
  return {
    app: {
      name: asked.variant === 'web' ? 'testing-web' : asked.variant === 'mobile' ? 'testing mobil' : 'testing-desktop',
      version: asked.version,
      commit: build.commit,
      buildNumber: asked.buildNumber ?? build.buildNumber,
      date: build.date,
      channel: build.channel,
      tag: build.tag,
      repo: APP_REPO,
    },
    parts: [
      { name: 'appkit', version: build.kit.version, commit: build.kit.commit, repo: KIT_REPO },
      { name: 'lib.nvim', version: null, commit: build.lib.commit, repo: build.lib.repo },
    ],
    engines: [
      {
        name: 'testing.nvim',
        repo: build.engine.repo,
        pinned: build.engine.commit,
        running: engine?.git ?? null,
        version: engine?.version ?? null,
        runtime: engine?.nvim ? t('versions.neovim', { version: engine.nvim }) : null,
        problem: engine === null ? silent : engine.git ? null : t(asked.from === 'export' ? 'versions.wrote_unknown' : 'versions.no_commit'),
      },
    ],
    env: { variant: asked.variant, os: system, arch: null },
  };
}

/** The words of the panel. An export has no engine that runs: its rows speak of the one that wrote it. */
export function labelsOf(asked: VersionsAsked, t: T): VersionsLabels {
  const labels = versionsLabels((key) => t(key as Key));
  if (asked.from === 'hub') return labels;
  return {
    ...labels,
    running: t('versions.wrote'),
    notRunning: labels.unknown,
    same: t('versions.wrote_same'),
    differs: t('versions.wrote_differs'),
  };
}
