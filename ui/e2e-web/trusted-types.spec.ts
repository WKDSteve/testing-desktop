// The single file demands Trusted Types of the browser and runs under it: no string reaches a sink that takes markup or a
// script, the page still reads an export folder and nothing is reported.

import { expect, isMachineFault, test } from './load-guard';
import { exportFiles, fakePicker, openExport, pageUrl, violations, watchPage } from './page';

test.use({ locale: 'en-US' });

test('the page runs under require-trusted-types-for, and a string sink is refused', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, exportFiles());
  await page.goto(pageUrl());
  await openExport(page);
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("require-trusted-types-for 'script'");
  expect(policy).toContain('trusted-types svelte-trusted-html');
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);

  const refused = await page.evaluate(() => {
    const tried = (write: () => void) => {
      try {
        write();
        return 'taken';
      } catch (error) {
        return error instanceof TypeError ? 'refused' : String(error);
      }
    };
    return {
      markup: tried(() => void (document.createElement('div').innerHTML = '<b>x</b>')),
      script: tried(() => void (document.createElement('script').src = 'blob:null/none')),
      policy: tried(() => void (window as unknown as { trustedTypes: { createPolicy(name: string, rules: object): unknown } }).trustedTypes.createPolicy('other', {})),
    };
  });
  expect(refused).toEqual({ markup: 'refused', script: 'refused', policy: 'refused' });
});
