import { expect, type Page } from '@playwright/test';
import careersEn from '../../src/modules/careers/i18n/en.json';
import shellEn from '../../src/shared/i18n/messages/en.json';

/*
 * A translation key that doesn't exist renders as the key itself (`careers.apply.titel`). The unit
 * guard (`src/test/translation-keys.guard.test.ts`) catches literal keys; this catches the rest on
 * every page a smoke spec opens (`settleStreams()` runs it after every `goto` and on the screen each
 * test ends on; `expectClean()` runs it too). It reads the visible text and the accessible labels
 * (`aria-label`, `placeholder`, `title`, `alt`) and fails on:
 * - a text or label that is a whole key of one of the website's namespaces, and
 * - a key that exists, anywhere inside a sentence; a dotted word that is not a key (a file name,
 *   a domain) is left alone.
 */

type Tree = { [key: string]: string | Tree };
/** Every key path, groups included. */
function keysOf(tree: Tree, prefix: string, out: Set<string>): Set<string> {
  for (const [k, v] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${k}` : k;
    out.add(path);
    if (typeof v === 'object') keysOf(v, path, out);
  }
  return out;
}

const MESSAGES = { ...shellEn, ...careersEn } as unknown as Tree;
const NAMESPACES = Object.keys(MESSAGES);
const KEYS = new Set([...keysOf(MESSAGES, '', new Set<string>())].filter((k) => k.includes('.')));

/** The raw keys in `texts` (`text "…"` / `aria-label="…" on <x>` labels for the report). */
export function rawKeysIn(texts: readonly { where: string; text: string }[], namespaces: readonly string[] = NAMESPACES, keys: ReadonlySet<string> = KEYS): string[] {
  const whole = new RegExp(`^(?:${namespaces.join('|')})\\.[A-Za-z0-9_.-]+$`);
  const inside = /(?<![\w.-])[A-Za-z][\w-]*(?:\.[\w-]+)+(?![\w-])/g;
  const hits: string[] = [];
  for (const { where, text } of texts) {
    const value = text.trim();
    if (whole.test(value)) {
      hits.push(`${where} "${value}"`);
      continue;
    }
    for (const m of value.matchAll(inside)) {
      if (keys.has(m[0])) hits.push(`${where} "${value}" (holds ${m[0]})`);
    }
  }
  return hits;
}

/** The page's visible texts and accessible labels. */
async function textsOf(page: Page): Promise<{ where: string; text: string }[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await page.evaluate(() => {
        const out: { where: string; text: string }[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const text = n.textContent?.trim() ?? '';
          const parent = n.parentElement;
          if (!text || !parent || parent.closest('script, style, template, [hidden]')) continue;
          out.push({ where: 'text', text });
        }
        for (const el of document.querySelectorAll('[aria-label], [placeholder], [title], [alt]')) {
          for (const attr of ['aria-label', 'placeholder', 'title', 'alt']) {
            const value = el.getAttribute(attr)?.trim();
            if (value) out.push({ where: `${attr} on <${el.tagName.toLowerCase()}>`, text: value });
          }
        }
        return out;
      });
    } catch (e) {
      // The page navigated mid-read: read the new one (it is the one to check). Anything else fails.
      const moved = /Execution context was destroyed|navigat|Target page, context or browser has been closed/i.test(String(e));
      if (!moved || attempt >= 3 || page.isClosed()) throw e;
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    }
  }
}

/** Fails when the page shows a raw translation key (see above). */
export async function expectNoRawKeys(page: Page): Promise<void> {
  if (page.isClosed()) return;
  const found = rawKeysIn(await textsOf(page));
  expect(found, `raw translation keys on ${page.url()} — the key is missing from the messages`).toEqual([]);
}
