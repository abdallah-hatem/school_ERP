import type { Page } from '@playwright/test';

/*
 * Every clickable thing shows the hand (building-frontends; the careers form's Send button and
 * consent box once showed the arrow). `settleStreams()` runs `expectPointerCursors` after every
 * `goto`, so each page any smoke spec opens is checked, new pages included.
 *
 * It walks every visible interactive element — the selector list below, labels of a checkable or
 * file control, and any other element React gave an `onClick` — and reads its computed cursor:
 *  - enabled: `pointer` (a plain element with its own `onClick` may show another deliberate cursor,
 *    `text` / `zoom-in`…, just not the arrow);
 *  - disabled (`:disabled`, `aria-disabled="true"`, `data-disabled`): `not-allowed`;
 *  - `progress` / `wait` always pass (a control busy sending says so).
 * Elements with `pointer-events: none` are skipped (the cursor shows what is under them), and so
 * is anything hidden or inert. The base rule lives in src/app/globals.css (`@layer base`);
 * src/test/pointer-cursor.guard.test.ts keeps it there. Kept in step with apps/website's copy.
 */

export const INTERACTIVE = [
  'button',
  'a[href]',
  'summary',
  'select',
  'input:is([type="checkbox"], [type="radio"], [type="file"], [type="submit"], [type="button"], [type="reset"], [type="image"], [type="range"], [type="color"])',
  ...['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio'].map((r) => `[role="${r}"]`),
].join(', ');

export interface CursorOffender {
  element: string;
  text: string;
  cursor: string;
  expected: string;
}

/** The visible interactive elements of the page whose computed cursor is wrong. */
export async function pointerCursorOffenders(page: Page): Promise<CursorOffender[]> {
  return page.evaluate((interactive) => {
    const CHECKABLE = 'input:is([type="checkbox"], [type="radio"], [type="file"]), [role="checkbox"], [role="switch"], [role="radio"]';
    const BUSY = new Set(['progress', 'wait']);
    const DATA_DISABLED = '[data-disabled]:not([data-disabled="false"])';
    const disabled = (el: Element) =>
      el.matches(`:disabled, [aria-disabled="true"], ${DATA_DISABLED}`) ||
      (el instanceof HTMLLabelElement && !!el.control && el.control.matches(`:disabled, ${DATA_DISABLED}`));
    const shown = (el: Element) => {
      if (el.closest('[inert], [aria-hidden="true"]')) return false;
      if (!el.checkVisibility({ visibilityProperty: true })) return false;
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    };
    const reactClick = (el: Element) => {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
      const props = key ? (el as unknown as Record<string, { onClick?: unknown } | undefined>)[key] : undefined;
      return typeof props?.onClick === 'function';
    };
    const describe = (el: Element) => {
      const id = el.getAttribute('data-testid') ?? el.id;
      const role = el.getAttribute('role');
      const type = el.getAttribute('type');
      return `<${el.tagName.toLowerCase()}${role ? ` role="${role}"` : ''}${type ? ` type="${type}"` : ''}${id ? ` ${el.getAttribute('data-testid') ? 'data-testid' : 'id'}="${id}"` : ''}>`;
    };

    const seen = new Set<Element>();
    const offenders: { element: string; text: string; cursor: string; expected: string }[] = [];
    const check = (el: Element, strict: boolean) => {
      if (seen.has(el)) return;
      seen.add(el);
      if (!shown(el)) return;
      const style = getComputedStyle(el);
      if (style.pointerEvents === 'none') return;
      const cursor = style.cursor;
      if (BUSY.has(cursor)) return;
      const off = disabled(el);
      const ok = off ? cursor === 'not-allowed' : strict ? cursor === 'pointer' : cursor !== 'auto' && cursor !== 'default';
      if (ok) return;
      const text = (el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      offenders.push({ element: describe(el), text, cursor, expected: off ? 'not-allowed' : strict ? 'pointer' : 'pointer (or another deliberate cursor)' });
    };

    for (const el of document.querySelectorAll(interactive)) check(el, true);
    for (const label of document.querySelectorAll('label')) {
      const control = label.control ?? label.querySelector(CHECKABLE);
      if (control && control.matches(CHECKABLE)) check(label, true);
    }
    for (const el of document.body.querySelectorAll('*')) if (!seen.has(el) && reactClick(el)) check(el, false);
    return offenders;
  }, INTERACTIVE);
}

/** Fails with every offender on the page, if there is any. */
export async function expectPointerCursors(page: Page): Promise<void> {
  let offenders: CursorOffender[];
  try {
    offenders = await pointerCursorOffenders(page);
  } catch (e) {
    // The page moved on (a client-side redirect) while being read: the next page is checked on its own goto.
    if (/context was destroyed|navigat|Target (page, context or browser )?(has been )?closed/i.test(String(e))) return;
    throw e;
  }
  if (offenders.length === 0) return;
  const lines = offenders.map((o) => `  ${o.element} "${o.text}" — cursor ${o.cursor}, expected ${o.expected}`);
  throw new Error(
    `${offenders.length} clickable element(s) on ${page.url()} show the wrong cursor (building-frontends: every ` +
      `clickable thing gets cursor-pointer, a disabled one cursor-not-allowed):\n${lines.join('\n')}`,
  );
}
