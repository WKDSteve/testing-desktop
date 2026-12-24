import type { Page } from '@playwright/test';

/**
 * Tab and Shift+Tab a few times: what had the focus that is neither in the open box nor the page itself (the browser
 * hands the focus to its own controls between the last and the first field, which a page sees as its body).
 */
export async function focusOutside(page: Page, selector: string): Promise<string[]> {
  const out: string[] = [];
  const inside = new Set<string>();
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    const at = await page.evaluate((s) => {
      const el = document.activeElement;
      const words = `${el?.tagName ?? ''} ${(el?.textContent ?? '').trim().slice(0, 24)}`;
      if (el === null || el === document.body) return { where: 'page', words };
      return { where: el.closest(s) ? 'box' : 'outside', words };
    }, selector);
    if (at.where === 'outside') out.push(at.words);
    if (at.where === 'box') inside.add(at.words);
  }
  // a check that never saw a field of the box would find nothing either
  if (inside.size === 0) out.push(`no field of ${selector} ever had the focus`);
  return out;
}
