import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

/*
 * A translation key that doesn't exist renders as the key itself (`payroll.list.titel`). The unit
 * guard (`src/test/translation-keys.guard.test.ts`) catches literal keys; this catches the rest —
 * keys built at run time — on every page a smoke spec opens (`settleStreams()` runs it after every
 * `goto` and on the screen each test ends on; `shoot()` and `settle()` run it on every dialog, menu
 * and tab a spec opens). It reads the visible text and the accessible labels (`aria-label`,
 * `placeholder`, `title`, `alt`) and fails on:
 * - a text or label that is a whole key of one of our namespaces (`payroll.list.titel`), and
 * - a key that exists, anywhere inside a sentence (`3 · payroll.list.title`); a dotted word that is
 *   not a key (a file name, `payroll.xlsx`) is left alone.
 */

const LOCALES_DIR = join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'locales', 'en');
const FILES = readdirSync(LOCALES_DIR).filter((name) => name.endsWith('.json'));
const namespaceOf = (file: string) => file.slice(0, -'.json'.length).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

type Tree = { [key: string]: string | Tree };
/** Every key path, groups included (`t` of a group path renders the path too). */
function keysOf(tree: Tree, prefix: string, out: Set<string>): Set<string> {
  for (const [k, v] of Object.entries(tree)) {
    const path = `${prefix}.${k}`;
    out.add(path);
    if (typeof v === 'object') keysOf(v, path, out);
  }
  return out;
}

const NAMESPACES = FILES.map(namespaceOf);
const KEYS = FILES.reduce(
  (keys, file) => keysOf(JSON.parse(readFileSync(join(LOCALES_DIR, file), 'utf8')) as Tree, namespaceOf(file), keys),
  new Set<string>(),
);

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
  expect(found, `raw translation keys on ${page.url()} — the key is missing from the locale files`).toEqual([]);
}
