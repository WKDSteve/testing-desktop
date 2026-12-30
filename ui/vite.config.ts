// The Vite and Vitest setup of the page: one config per build mode (hub page, web variant, mobile page) and the unit
// tests they share.

import { existsSync, readFileSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { parseAst } from 'vite';
import { defineConfig } from 'vitest/config';
import { hubOnlyViewsPlugin } from './build/hubOnlyViews.ts';
import { packWordsPlugin } from './build/packWords.ts';
import { buildInfo } from './src/lib/buildInfo.ts';

// What this build is made of, for the window "Versions": the pins from the lock files, the commit and the release from
// the workflow that builds. The day of a build that names its commit is now; one on a developer's machine has none.
const text = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const built = process.env['APP_COMMIT'] ? { APP_DATE: new Date().toISOString() } : {};
const build = buildInfo(
  { ...built, ...process.env },
  { engineLock: text('../engine.lock'), packageJson: text('./package.json'), pnpmLock: text('./pnpm-lock.yaml') },
);
const define = { __BUILD__: JSON.stringify(build) };

const test = {
  environment: 'node' as const,
  // e2e/*.test.ts: the cleanup of the browser tests, checked without a hub (the browser tests are e2e/*.spec.ts).
  // web/: the packing, the checks and the sources of the web page (with Node's file system, so not under src/).
  // build/: the steps of the build (the packing of the dictionaries), checked against a real build.
  // Some tests parse every component of the page, a second on an idle machine: the runner that publishes shares its
  // machine and took 5 to 6 s for them (web.yml on aa2140b, red on the default of 5 s).
  testTimeout: 30_000,
  globalSetup: ['build/testPriority.ts'],
  include: ['src/**/*.test.ts', 'e2e/**/*.test.ts', 'web/**/*.test.mjs', 'web/**/*.test.ts', 'build/**/*.test.ts'],
};

// `vite build --mode web` builds the page of the web variant: one module with everything in it, out of `dist-web/`.
// `web/pack.mjs` turns that into the single `testing.html`. Nothing in it may fetch: no preload, no split chunk, no file
// next to the page, so an icon is a data: URL.
const web = defineConfig({
  plugins: [
    svelte(),
    packWordsPlugin(['src/lib/i18n.ts', 'src/lib/i18n-editor.ts', 'src/lib/i18n-machines.ts', 'src/lib/i18n-versions.ts', 'src/lib/i18n-web.ts'], parseAst),
    hubOnlyViewsPlugin(['Code', 'Usage'], (view) => existsSync(new URL(`src/views/${view}.svelte`, import.meta.url))),
  ],
  base: './',
  define: {
    ...define,
    __WEB_BUILD__: JSON.stringify(process.env['WEB_BUILD'] ?? null),
  },
  build: {
    outDir: 'dist-web',
    target: 'es2022',
    assetsInlineLimit: (file) => file.endsWith('.svg'),
    modulePreload: false,
    cssCodeSplit: false,
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: 'index.web.html',
      output: { codeSplitting: false },
    },
  },
  test,
});

// The page is served by the hub on a fixed origin. Nothing is inlined: no
// data: URL, no inline script (the CSP of the shell allows 'self' only). The dictionaries of all three builds are packed
// (build/packWords.ts): keys are in a build once and shortened; a build only, the tests and `vite dev` read the source.
const hub = defineConfig({
  plugins: [svelte(), packWordsPlugin(['src/lib/i18n.ts', 'src/lib/i18n-commits.ts', 'src/lib/i18n-editor.ts', 'src/lib/i18n-machines.ts', 'src/lib/i18n-usage.ts', 'src/lib/i18n-versions.ts'], parseAst)],
  base: './',
  define,
  build: {
    outDir: 'dist',
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
  test,
});

// `vite build --mode mobile` builds the page of testing mobil into `dist-mobile/`, which the Tauri shell (mobile/)
// bundles: files of its own origin only, no inline script, as under the policy of the shell's WebView.
const mobile = defineConfig({
  plugins: [svelte(), packWordsPlugin(['src/lib/i18n.ts', 'src/lib/i18n-machines.ts', 'src/lib/i18n-usage.ts', 'src/lib/i18n-versions.ts', 'src/lib/i18n-mobile.ts'], parseAst)],
  base: './',
  define,
  build: {
    outDir: 'dist-mobile',
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
    rollupOptions: {
      input: 'index.mobile.html',
    },
  },
  test,
});

export default ({ mode }: { mode: string }) => (mode === 'web' ? web : mode === 'mobile' ? mobile : hub);
