import { test, type Page } from '@playwright/test';

import { expectPointerCursors, takeCursorFindings, watchCursors } from './cursor';
import { expectNoRawKeys } from './raw-keys';

/*
 * A page streams in: the server sends the shell with a fallback, then each finished Suspense
 * boundary as a hidden `<div hidden id="S:n">`, and React's inline reveal (`$RC` → `$RV`, on the
 * next animation frame) swaps it into place. Until that swap the content exists twice — the hidden
 * copy and, once hydration renders it, the visible one — so a one-shot read in that window
 * (`textContent()`, `evaluate()`, a strict locator) sees two elements. The window is short and
 * exists on every page; more data or a loaded CI machine only widens it.
 *
 * `streamSettled` waits for it to close: the document has loaded and no hidden streamed copy is
 * left. `settleStreams()` (call it once at the top of a spec file) makes every `goto` in that
 * file wait for it, on every page the file opens. If a hidden copy outlives `STREAM_TIMEOUT_MS`,
 * the reveal never ran — a real app bug — and the wait fails saying so.
 */

const STREAM_TIMEOUT_MS = 10_000;
let maxWaitMs = 0;
let waits = 0;

/** Waits until the page has loaded and no hidden streamed Suspense copy (`div[hidden][id^="S:"]`) is left. */
export async function streamSettled(page: Page): Promise<number> {
  const started = Date.now();
  // A page without JavaScript (the skeleton capture) never runs the reveal: nothing to wait for.
  const scripted = await page
    .evaluate(() => typeof (window as unknown as { $RC?: unknown }).$RC === 'function' || !document.querySelector('div[hidden][id^="S:"]'))
    .catch(() => false);
  if (!scripted) return 0;
  try {
    await page.waitForFunction(
      () => document.readyState === 'complete' && !document.querySelector('div[hidden][id^="S:"]'),
      undefined,
      { timeout: STREAM_TIMEOUT_MS },
    );
  } catch (e) {
    const left = await page
      .evaluate(() => [...document.querySelectorAll('div[hidden][id^="S:"]')].map((d) => d.id))
      .catch(() => []);
    throw new Error(
      `stream never settled on ${page.url()} after ${STREAM_TIMEOUT_MS} ms — hidden streamed copies still in the page: ${left.join(', ') || 'none'} (${String(e)})`,
    );
  }
  const waited = Date.now() - started;
  waits += 1;
  maxWaitMs = Math.max(maxWaitMs, waited);
  return waited;
}

type Goto = Page['goto'];

/**
 * Every `page.goto` in this spec file (any page a test opens, in any of its contexts) waits for
 * `streamSettled` after the navigation, then checks that no raw translation key shows
 * (`./raw-keys.ts`) and that every clickable element shows the right cursor (`./cursor.ts`).
 * Each context also gets the in-page cursor watcher (client navigations, dialogs and menus
 * opening, rows arriving later), whose findings fail the test at its end, and the screen a test
 * ends on is checked for raw keys again (after its clicks and client navigations). The `goto`
 * wrapper is installed for each test and removed after it. The file's longest stream wait is
 * logged at the end (`[stream-settled]`).
 */
export function settleStreams(): void {
  let restore: (() => void) | undefined;
  test.beforeEach(async ({ page, context }) => {
    takeCursorFindings();
    await watchCursors(context);
    const proto = Object.getPrototypeOf(page) as { goto: Goto };
    const original = proto.goto;
    proto.goto = async function (this: Page, ...args: Parameters<Goto>) {
      await watchCursors(this.context());
      const response = await original.apply(this, args);
      await streamSettled(this);
      await expectNoRawKeys(this);
      await expectPointerCursors(this);
      return response;
    } as Goto;
    restore = () => {
      proto.goto = original;
    };
  });
  test.afterEach(async ({ page }, info) => {
    restore?.();
    restore = undefined;
    // The screen the test ends on (after clicks, dialogs, client navigations) shows no raw key.
    if (!page.isClosed() && info.status === info.expectedStatus) await expectNoRawKeys(page);
    // Let a pending in-page scan (debounced after the last change) report before judging.
    if (!page.isClosed()) await page.waitForTimeout(600).catch(() => undefined);
    const found = [...new Set(takeCursorFindings())];
    if (found.length > 0) {
      throw new Error(
        `${found.length} element(s) showed the wrong cursor during this test (building-frontends: every clickable thing ` +
          `gets cursor-pointer, a disabled one cursor-not-allowed, nothing else either):\n  ${found.join('\n  ')}`,
      );
    }
  });
  test.afterAll(({ browserName }, info) => {
    void browserName;
    console.log(`[stream-settled] ${info.file.split('/').pop()}: ${waits} waits, longest ${maxWaitMs} ms`);
  });
}
