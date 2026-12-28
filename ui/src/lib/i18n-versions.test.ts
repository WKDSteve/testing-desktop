// The words of the kit's panel are a copy (i18n-versions.ts says why): a new kit that changes one, or has one more, is
// seen here and not on the page.
import { kitTexts } from 'appkit-ui/i18n';
import { describe, expect, it } from 'vitest';
import { VERSIONS_DICTIONARIES } from './i18n-versions';

const ofPanel = (words: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(words).filter(([key]) => key.startsWith('kit.versions.')));

describe('the words of the window "Versions"', () => {
  for (const lang of ['en', 'de'] as const) {
    it(`are those of the kit where the kit has them: ${lang}`, () => {
      const kit = ofPanel(kitTexts[lang]);
      expect(Object.keys(kit).length).toBeGreaterThan(20);
      expect(ofPanel(VERSIONS_DICTIONARIES[lang])).toEqual(kit);
    });
  }
});
