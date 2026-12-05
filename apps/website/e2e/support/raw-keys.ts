import { expect, type Page } from '@playwright/test';
import careersEn from '../../src/modules/careers/i18n/en.json';
import shellEn from '../../src/shared/i18n/messages/en.json';

/*
 * A translation key that doesn't exist renders as the key itself (`careers.apply.titel`). The unit
 * guard (`src/test/translation-keys.guard.test.ts`) catches literal keys; this catches the rest on
 * every page a smoke spec opens: no visible text and no accessible label (`aria-label`,
 * `placeholder`, `title`, `alt`) may be a bare key of one of the website's namespaces.
 * `settleStreams()` runs it after every `goto`.
 */

const NAMESPACES = [...Object.keys(shellEn), ...Object.keys(careersEn)];

/** Fails when the page shows a raw translation key: `ns.part…` where `ns` is one of ours. */
export async function expectNoRawKeys(page: Page): Promise<void> {
  const found = await page
    .evaluate((nss) => {
      const raw = new RegExp(`^(?:${nss.join('|')})\\.[A-Za-z0-9_.-]+$`);
      const hits: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent?.trim() ?? '';
        const parent = n.parentElement;
        if (!text || !parent || parent.closest('script, style, template, [hidden]')) continue;
        if (raw.test(text)) hits.push(`text "${text}"`);
      }
      for (const el of document.querySelectorAll('[aria-label], [placeholder], [title], [alt]')) {
        for (const attr of ['aria-label', 'placeholder', 'title', 'alt']) {
          const value = el.getAttribute(attr)?.trim();
          if (value && raw.test(value)) hits.push(`${attr}="${value}" on <${el.tagName.toLowerCase()}>`);
        }
      }
      return hits;
    }, NAMESPACES)
    // The page navigated away mid-check: the next `goto` checks again.
    .catch(() => [] as string[]);
  expect(found, `raw translation keys on ${page.url()} — the key is missing from the messages`).toEqual([]);
}
