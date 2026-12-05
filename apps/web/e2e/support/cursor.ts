import type { BrowserContext, Page } from '@playwright/test';

/*
 * Every clickable thing shows the hand, and nothing else does (building-frontends; the careers
 * form's Send button and consent box once showed the arrow). `settleStreams()` wires it into every
 * smoke spec, so new pages and screens are checked without anyone asking:
 *  - after every `goto`, once the stream settled and React hydrated (`expectPointerCursors`), failing
 *    right there;
 *  - inside the page, whenever the DOM settles (debounced): a client navigation or redirect, a
 *    dialog, menu or popover opening, rows arriving after load. Those findings fail the test at its
 *    end (`takeCursorFindings`), listed with their page.
 *
 * What it checks (`scanCursors`), on visible elements only (hidden, inert, aria-hidden and
 * `pointer-events: none` ones are skipped):
 *  - too little: an enabled interactive element (the list below, a label of a checkable or file
 *    control, any element React gave a click handler) must show an interactive cursor — pointer, or
 *    a deliberate grab / move / copy / zoom-in / zoom-out (`text` too for a plain element whose
 *    click puts the caret somewhere); a disabled one `not-allowed`; `progress` / `wait` always pass;
 *  - too much: the pointer may not start on anything else — a label of a text field, plain text, an
 *    `<a>` without href — unless an ancestor handles the click.
 * The base rule lives in src/app/globals.css (`@layer base`); src/test/pointer-cursor.guard.test.ts
 * keeps it there. Kept in step with apps/website's copy.
 */

export const INTERACTIVE = [
  'button',
  'a[href]',
  'summary',
  'select:not([multiple])',
  'input:is([type="checkbox"], [type="radio"], [type="file"], [type="submit"], [type="button"], [type="reset"], [type="image"], [type="color"])',
  ...['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio'].map((r) => `[role="${r}"]`),
].join(', ');

export interface CursorOffender {
  element: string;
  text: string;
  cursor: string;
  expected: string;
}

/** Runs in the page: the visible elements whose computed cursor is wrong. Self-contained (serialised). */
export function scanCursors(interactive: string): CursorOffender[] {
  const CHECKABLE = 'input:is([type="checkbox"], [type="radio"], [type="file"]), [role="checkbox"], [role="switch"], [role="radio"]';
  const DATA_DISABLED = '[data-disabled]:not([data-disabled="false"])';
  const BUSY = new Set(['progress', 'wait']);
  const ACTIVE = new Set(['pointer', 'grab', 'grabbing', 'move', 'copy', 'zoom-in', 'zoom-out']);
  const HANDLERS = ['onClick', 'onPointerDown', 'onPointerUp', 'onMouseDown', 'onMouseUp'];

  const disabled = (el: Element) =>
    el.matches(`:disabled, [aria-disabled="true"], ${DATA_DISABLED}`) ||
    (el instanceof HTMLLabelElement && !!checkableOf(el) && checkableOf(el)!.matches(`:disabled, [aria-disabled="true"], ${DATA_DISABLED}`));
  function checkableOf(label: HTMLLabelElement): Element | null {
    const control = label.control ?? label.querySelector(CHECKABLE);
    return control && control.matches(CHECKABLE) ? control : null;
  }
  const shown = (el: Element) => {
    if (el.closest('[inert], [aria-hidden="true"]')) return false;
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const props = (el: Element) => {
    const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
    return key ? ((el as unknown as Record<string, Record<string, unknown> | undefined>)[key] ?? null) : null;
  };
  const handles = (el: Element) => {
    const p = props(el);
    return (!!p && HANDLERS.some((h) => typeof p[h] === 'function')) || el.hasAttribute('onclick');
  };
  const describe = (el: Element) => {
    const testId = el.getAttribute('data-testid');
    const role = el.getAttribute('role');
    const type = el.getAttribute('type');
    const named = testId ? ` data-testid="${testId}"` : el.id ? ` id="${el.id}"` : '';
    return `<${el.tagName.toLowerCase()}${role ? ` role="${role}"` : ''}${type ? ` type="${type}"` : ''}${named}>`;
  };
  const textOf = (el: Element) =>
    (el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 60);

  const offenders: CursorOffender[] = [];
  const seen = new Set<Element>();
  const report = (el: Element, cursor: string, expected: string) => offenders.push({ element: describe(el), text: textOf(el), cursor, expected });

  // Too little: every interactive element shows an interactive cursor.
  const check = (el: Element, plain: boolean) => {
    if (seen.has(el)) return;
    seen.add(el);
    if (!shown(el)) return;
    const style = getComputedStyle(el);
    if (style.pointerEvents === 'none') return;
    const cursor = style.cursor;
    if (BUSY.has(cursor)) return;
    if (disabled(el)) {
      if (cursor !== 'not-allowed') report(el, cursor, 'not-allowed (disabled)');
      return;
    }
    if (ACTIVE.has(cursor) || (plain && cursor === 'text')) return;
    report(el, cursor, 'pointer');
  };
  for (const el of document.querySelectorAll(interactive)) check(el, false);
  for (const label of document.querySelectorAll('label')) if (checkableOf(label)) check(label, false);
  const all = document.body ? [...document.body.querySelectorAll('*')] : [];
  for (const el of all) if (!seen.has(el) && props(el) && typeof props(el)!.onClick === 'function') check(el, true);

  // Too much: the pointer starts only where a click does something.
  for (const el of all) {
    if (!(el instanceof HTMLElement) || seen.has(el)) continue;
    const style = getComputedStyle(el);
    if (style.cursor !== 'pointer' || style.pointerEvents === 'none') continue;
    const parent = el.parentElement;
    if (parent && getComputedStyle(parent).cursor === 'pointer') continue; // inherited: judged where it starts
    if (!shown(el)) continue;
    let owner: Element | null = el;
    let ok = false;
    while (owner && owner !== document.body) {
      if (owner.matches(interactive) || handles(owner)) {
        ok = true;
        break;
      }
      if (owner instanceof HTMLLabelElement) {
        ok = !!checkableOf(owner);
        break;
      }
      owner = owner.parentElement;
    }
    if (!ok) {
      const label = el.closest('label');
      const what = label?.control ? 'label of a text field' : el.matches('a:not([href])') ? '<a> without href' : 'nothing clickable';
      report(label ?? el, 'pointer', `no pointer (${what})`);
    }
  }
  return offenders;
}

/**
 * Runs in the page (init script): re-scans whenever the DOM has been quiet for a moment after a
 * change, once React has hydrated, and reports new offenders through `__cursorReport`.
 */
function cursorWatcher(scan: (interactive: string) => CursorOffender[], interactive: string): void {
  const w = window as unknown as { __cursorWatch?: boolean; __cursorReport?: (url: string, list: unknown[]) => void; __next_f?: unknown };
  if (w.__cursorWatch || window.top !== window) return;
  w.__cursorWatch = true;
  const reported = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hydrated = () => !w.__next_f || (!!document.body && Object.keys(document.body).some((k) => k.startsWith('__reactFiber$')));
  const run = () => {
    timer = undefined;
    if (!hydrated() || document.querySelector('div[hidden][id^="S:"]')) return schedule();
    let found: CursorOffender[];
    try {
      found = scan(interactive);
    } catch (e) {
      found = [{ element: '(the cursor scan itself failed)', text: String(e), cursor: '-', expected: 'a scan that runs' }];
    }
    const fresh = found.filter((o) => {
      const key = `${location.pathname}|${o.element}|${o.text}|${o.cursor}`;
      if (reported.has(key)) return false;
      reported.add(key);
      return true;
    });
    if (fresh.length) void w.__cursorReport?.(location.href, fresh);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, 400);
  };
  const start = () => {
    new MutationObserver(schedule).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'disabled', 'aria-disabled', 'data-disabled', 'data-state', 'hidden', 'role', 'href'],
    });
    schedule();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}

const findings: string[] = [];
const watched = new WeakSet<BrowserContext>();

/** Starts the in-page watcher in every page of this context (from its next navigation on). */
export async function watchCursors(context: BrowserContext): Promise<void> {
  if (watched.has(context)) return;
  watched.add(context);
  await context.exposeBinding('__cursorReport', (_source, url: string, list: CursorOffender[]) => {
    for (const o of list) findings.push(`${url}: ${o.element} "${o.text}" — cursor ${o.cursor}, expected ${o.expected}`);
  });
  // Source inlined (no eval): the pages' CSP forbids it, and init scripts are exempt from CSP.
  await context.addInitScript({ content: `(${cursorWatcher.toString()})(${scanCursors.toString()}, ${JSON.stringify(INTERACTIVE)});` });
}

/** The watcher's findings since the last call (each test starts empty). */
export function takeCursorFindings(): string[] {
  return findings.splice(0);
}

/** Waits until React has hydrated the page (pages without Next.js, or without JavaScript, at once). */
async function hydrated(page: Page): Promise<void> {
  const next = await page.evaluate(() => !!(window as unknown as { __next_f?: unknown }).__next_f).catch(() => false);
  if (!next) return;
  await page.waitForFunction(() => !!document.body && Object.keys(document.body).some((k) => k.startsWith('__reactFiber$')), undefined, {
    timeout: 15_000,
  });
}

/** The visible elements of the page whose computed cursor is wrong, after hydration. */
export async function pointerCursorOffenders(page: Page): Promise<CursorOffender[]> {
  await hydrated(page);
  return page.evaluate(scanCursors, INTERACTIVE);
}

/** Fails with every offender on the page, if there is any. */
export async function expectPointerCursors(page: Page): Promise<void> {
  let offenders: CursorOffender[];
  try {
    offenders = await pointerCursorOffenders(page);
  } catch (e) {
    // A client-side redirect replaced the document mid-read: the watcher checks the next page.
    if (/Execution context was destroyed/.test(String(e))) return;
    throw e;
  }
  if (offenders.length === 0) return;
  const lines = offenders.map((o) => `  ${o.element} "${o.text}" — cursor ${o.cursor}, expected ${o.expected}`);
  throw new Error(
    `${offenders.length} element(s) on ${page.url()} show the wrong cursor (building-frontends: every clickable thing ` +
      `gets cursor-pointer, a disabled one cursor-not-allowed, nothing else either):\n${lines.join('\n')}`,
  );
}
