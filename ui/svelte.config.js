// The Svelte setup of the page: styles and TypeScript in components go through the preprocessor of the Vite plugin, and
// the class that scopes the styles of a component is a short one (build/scopeClass.ts).

import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { scopeClass } from './build/scopeClass.ts';

export default {
  preprocess: vitePreprocess(),
  compilerOptions: { cssHash: scopeClass() },
};
